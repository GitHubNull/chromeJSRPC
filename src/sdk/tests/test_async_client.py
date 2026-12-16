"""Unit tests for AsyncJsrpcClient using httpx.MockTransport."""

from __future__ import annotations

import json
from typing import Any, Callable

import httpx
import pytest

from chrome_jsrpc import (
    AsyncJsrpcClient,
    AuthenticationError,
    BatchError,
    BatchOutcome,
    RemoteError,
    TransportError,
)

Handler = Callable[[httpx.Request], httpx.Response]


def make_async_client(handler: Handler, **kwargs: Any) -> AsyncJsrpcClient:
    return AsyncJsrpcClient(
        "http://relay.test/",
        token="tok",
        transport=httpx.MockTransport(handler),
        **kwargs,
    )


def body_of(request: httpx.Request) -> Any:
    return json.loads(request.content)


async def test_async_call_roundtrip() -> None:
    captured: dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = body_of(request)
        captured["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"ok": True, "result": {"cipher": "xyz"}})

    async with make_async_client(handler) as client:
        result = await client.call("enc", "data", "key", agent="a1", timeout_ms=4000)

    assert result == {"cipher": "xyz"}
    assert captured["auth"] == "Bearer tok"
    assert captured["body"] == {
        "function": "enc",
        "args": ["data", "key"],
        "agent": "a1",
        "timeout_ms": 4000,
    }


async def test_async_batch_success_and_failure_modes() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert body_of(request)["items"] == [[1], [2]]
        return httpx.Response(
            200,
            json={
                "ok": True,
                "results": [
                    {"ok": True, "value": 2},
                    {"ok": False, "error": {"code": "PAGE_ERROR", "message": "bad input"}},
                ],
            },
        )

    async with make_async_client(handler) as client:
        with pytest.raises(BatchError) as excinfo:
            await client.batch("double", [[1], [2]])
        assert isinstance(excinfo.value.outcomes[1], BatchOutcome)
        outcomes = await client.batch("double", [[1], [2]], raise_on_error=False)

    assert excinfo.value.function == "double"
    assert [o.ok for o in outcomes] == [True, False]
    assert outcomes[0].value == 2
    assert outcomes[1].error is not None and outcomes[1].error.message == "bad input"


async def test_async_errors_mapping() -> None:
    def handler_401(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            json={"ok": False, "error": {"code": "UNAUTHORIZED", "message": "nope"}},
        )

    async with make_async_client(handler_401) as client:
        with pytest.raises(AuthenticationError):
            await client.call("f")

    def handler_timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    async with make_async_client(handler_timeout) as client:
        with pytest.raises(TransportError):
            await client.call("f")

    def handler_503(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            503,
            json={"ok": False, "error": {"code": "NO_AGENT", "message": "no agents connected"}},
        )

    async with make_async_client(handler_503) as client:
        with pytest.raises(RemoteError) as excinfo:
            await client.call("f")
    assert excinfo.value.code == "NO_AGENT"
    assert excinfo.value.status_code == 503


async def test_async_health_and_agents() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/health":
            assert "authorization" not in request.headers
            return httpx.Response(200, json={"status": "ok", "agents": 1, "version": "0.1.0"})
        assert request.headers.get("authorization") == "Bearer tok"
        return httpx.Response(
            200,
            json={"agents": [{"id": "a1", "name": "n1", "version": "0.1.0", "functions": []}]},
        )

    async with make_async_client(handler) as client:
        health = await client.health()
        agents = await client.agents()

    assert health.status == "ok" and health.agents == 1
    assert len(agents) == 1 and agents[0].id == "a1"


async def test_async_context_manager_closes_client() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"ok": True, "result": 1})

    client = make_async_client(handler)
    async with client:
        assert await client.call("f") == 1
    with pytest.raises(RuntimeError):
        await client.call("f")
