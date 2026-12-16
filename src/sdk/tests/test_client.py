"""Unit tests for the synchronous JsrpcClient using httpx.MockTransport."""

from __future__ import annotations

import json
from typing import Any, Callable

import httpx
import pytest

from chrome_jsrpc import (
    AgentFunction,
    AgentInfo,
    AuthenticationError,
    BatchError,
    BatchOutcome,
    Health,
    JsrpcClient,
    RemoteError,
    TransportError,
)

Handler = Callable[[httpx.Request], httpx.Response]


def make_client(handler: Handler, **kwargs: Any) -> JsrpcClient:
    return JsrpcClient(
        "http://relay.test/",
        token="tok",
        transport=httpx.MockTransport(handler),
        **kwargs,
    )


def body_of(request: httpx.Request) -> Any:
    return json.loads(request.content)


def test_call_sends_expected_request_and_returns_result() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "result": "ENC", "elapsed_ms": 3})

    with make_client(handler) as client:
        result = client.call("aesEncrypt", "hello", "key")

    assert result == "ENC"
    assert len(seen) == 1
    request = seen[0]
    assert request.method == "POST"
    assert str(request.url) == "http://relay.test/api/v1/call"
    assert request.headers["authorization"] == "Bearer tok"
    assert body_of(request) == {"function": "aesEncrypt", "args": ["hello", "key"]}


def test_call_without_args_sends_empty_args_list() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = body_of(request)
        return httpx.Response(200, json={"ok": True, "result": None})

    with make_client(handler) as client:
        assert client.call("noop") is None
    assert captured["body"] == {"function": "noop", "args": []}


def test_call_forwards_routing_and_timeout_options() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = body_of(request)
        return httpx.Response(200, json={"ok": True, "result": 1})

    with make_client(handler) as client:
        client.call("f", 1, agent="agent-2", tab_id=7, timeout_ms=5000)

    assert captured["body"] == {
        "function": "f",
        "args": [1],
        "agent": "agent-2",
        "tab_id": 7,
        "timeout_ms": 5000,
    }


def test_call_maps_remote_error_envelope() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            404,
            json={"ok": False, "error": {"code": "FUNCTION_NOT_FOUND", "message": "no such fn"}},
        )

    with make_client(handler) as client:
        with pytest.raises(RemoteError) as excinfo:
            client.call("missing")
    err = excinfo.value
    assert err.code == "FUNCTION_NOT_FOUND"
    assert err.message == "no such fn"
    assert err.status_code == 404
    assert "FUNCTION_NOT_FOUND" in str(err)


def test_call_maps_401_to_authentication_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            json={"ok": False, "error": {"code": "UNAUTHORIZED", "message": "bad token"}},
        )

    with make_client(handler) as client:
        with pytest.raises(AuthenticationError) as excinfo:
            client.call("f")
    assert "bad token" in str(excinfo.value)
    assert excinfo.value.code == "UNAUTHORIZED"


def test_call_maps_non_json_error_response() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(502, text="Bad Gateway")

    with make_client(handler) as client:
        with pytest.raises(RemoteError) as excinfo:
            client.call("f")
    assert excinfo.value.code == "HTTP_502"
    assert excinfo.value.status_code == 502


def test_call_maps_non_json_success_to_transport_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="<html>not json</html>")

    with make_client(handler) as client:
        with pytest.raises(TransportError):
            client.call("f")


def test_call_maps_timeout_to_transport_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    with make_client(handler) as client:
        with pytest.raises(TransportError) as excinfo:
            client.call("f")
    assert "超时" in str(excinfo.value)


def test_call_maps_connect_error_to_transport_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with make_client(handler) as client:
        with pytest.raises(TransportError) as excinfo:
            client.call("f")
    assert "http://relay.test" in str(excinfo.value)


def test_missing_token_raises_before_network(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("JSRPC_TOKEN", raising=False)
    called = False

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal called
        called = True
        return httpx.Response(200, json={"ok": True, "result": 1})

    with JsrpcClient("http://relay.test", transport=httpx.MockTransport(handler)) as client:
        with pytest.raises(AuthenticationError):
            client.call("f")
    assert called is False


def test_batch_all_success_returns_values() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = body_of(request)
        return httpx.Response(
            200,
            json={
                "ok": True,
                "results": [{"ok": True, "value": "A"}, {"ok": True, "value": "B"}],
                "elapsed_ms": 5,
            },
        )

    with make_client(handler) as client:
        values = client.batch("enc", [["a", "k"], ["b", "k"]])

    assert values == ["A", "B"]
    assert captured["body"] == {"function": "enc", "items": [["a", "k"], ["b", "k"]]}


def test_batch_default_raises_batch_error_on_partial_failure() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "ok": True,
                "results": [
                    {"ok": True, "value": "A"},
                    {"ok": False, "error": {"code": "PAGE_ERROR", "message": "boom"}},
                ],
            },
        )

    with make_client(handler) as client:
        with pytest.raises(BatchError) as excinfo:
            client.batch("enc", [["a"], ["b"]])
    err = excinfo.value
    assert err.function == "enc"
    assert len(err.outcomes) == 2
    assert err.outcomes[0].ok is True
    assert err.outcomes[0].value == "A"
    assert err.outcomes[1].ok is False
    assert isinstance(err.outcomes[1].error, RemoteError)
    assert err.outcomes[1].error.code == "PAGE_ERROR"
    assert err.outcomes[1].error.message == "boom"
    assert "1/2" in str(err)


def test_batch_raise_on_error_false_returns_outcomes() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "ok": True,
                "results": [
                    {"ok": True, "value": 1},
                    {"ok": False, "error": {"code": "PAGE_SERIALIZATION", "message": "bad"}},
                ],
            },
        )

    with make_client(handler) as client:
        outcomes = client.batch("f", [[1], [2]], raise_on_error=False)

    assert isinstance(outcomes, list)
    assert all(isinstance(item, BatchOutcome) for item in outcomes)
    assert outcomes[0].ok is True and outcomes[0].value == 1 and outcomes[0].error is None
    assert outcomes[1].ok is False and outcomes[1].value is None
    assert outcomes[1].error is not None and outcomes[1].error.code == "PAGE_SERIALIZATION"


def test_batch_rejects_string_or_scalar_items() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("should not be called")

    with make_client(handler) as client:
        with pytest.raises(ValueError):
            client.batch("f", ["not-a-tuple"])
        with pytest.raises(ValueError):
            client.batch("f", [123])  # type: ignore[list-item]


def test_batch_accepts_generator_and_maps_top_level_errors() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert body_of(request)["items"] == [[1], [2]]
        return httpx.Response(
            409,
            json={"ok": False, "error": {"code": "NO_MATCHING_TAB", "message": "no tab"}},
        )

    with make_client(handler) as client:
        with pytest.raises(RemoteError) as excinfo:
            client.batch("f", (tuple(x) for x in [[1], [2]]))
    assert excinfo.value.code == "NO_MATCHING_TAB"


def test_batch_malformed_results_raise_transport_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True, "results": [{"value": 1}]})

    with make_client(handler) as client:
        with pytest.raises(TransportError):
            client.batch("f", [[1]])

    def handler2(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True})

    with make_client(handler2) as client:
        with pytest.raises(TransportError):
            client.batch("f", [[1]], raise_on_error=False)


def test_agents_parses_connected_agents() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert str(request.url) == "http://relay.test/api/v1/agents"
        assert request.headers["authorization"] == "Bearer tok"
        return httpx.Response(
            200,
            json={
                "agents": [
                    {
                        "id": "agent-1",
                        "name": "win-test",
                        "version": "0.1.0",
                        "connected_at_ms": 1234,
                        "functions": [
                            {"name": "enc", "description": "encrypt", "url_pattern": "<all_urls>"}
                        ],
                    }
                ]
            },
        )

    with make_client(handler) as client:
        agents = client.agents()

    assert len(agents) == 1
    info = agents[0]
    assert isinstance(info, AgentInfo)
    assert (info.id, info.name, info.version, info.connected_at_ms) == (
        "agent-1",
        "win-test",
        "0.1.0",
        1234,
    )
    assert info.functions == [AgentFunction(name="enc", description="encrypt", url_pattern="<all_urls>")]


def test_health_is_unauthenticated() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://relay.test/health"
        assert "authorization" not in request.headers
        return httpx.Response(200, json={"status": "ok", "agents": 2, "version": "0.1.0"})

    with JsrpcClient("http://relay.test", token="", transport=httpx.MockTransport(handler)) as client:
        health = client.health()
    assert health == Health(status="ok", agents=2, version="0.1.0")


def test_env_configuration_and_explicit_override(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JSRPC_URL", "http://env.test:9999/")
    monkeypatch.setenv("JSRPC_TOKEN", "env-tok")
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"ok": True, "agents": []})

    with JsrpcClient(transport=httpx.MockTransport(handler)) as client:
        client.agents()
    assert str(seen[0].url) == "http://env.test:9999/api/v1/agents"
    assert seen[0].headers["authorization"] == "Bearer env-tok"

    with JsrpcClient("http://override.test", token="explicit", transport=httpx.MockTransport(handler)) as client:
        client.agents()
    assert str(seen[1].url) == "http://override.test/api/v1/agents"
    assert seen[1].headers["authorization"] == "Bearer explicit"


def test_context_manager_closes_client() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True, "result": 1})

    client = make_client(handler)
    with client:
        assert client.call("f") == 1
    with pytest.raises(RuntimeError):
        client.call("f")
