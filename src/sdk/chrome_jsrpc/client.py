"""Synchronous and asynchronous clients for chromeJSRPC."""

from __future__ import annotations

import os
from typing import Any, Iterable, Sequence

import httpx

from .errors import (
    AuthenticationError,
    BatchError,
    JsrpcError,
    RemoteError,
    TransportError,
)
from .models import AgentInfo, BatchOutcome, Health

DEFAULT_BASE_URL = "http://127.0.0.1:8899"
DEFAULT_HTTP_TIMEOUT = 60.0


class _Config:
    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        timeout: float | None = None,
    ) -> None:
        url = base_url or os.environ.get("JSRPC_URL") or DEFAULT_BASE_URL
        self.base_url = url.rstrip("/")
        self.token = token if token is not None else os.environ.get("JSRPC_TOKEN", "")
        self.timeout = timeout

    def auth_headers(self) -> dict[str, str]:
        if not self.token:
            raise AuthenticationError("缺少 token：请传入 token= 或设置环境变量 JSRPC_TOKEN")
        return {"Authorization": f"Bearer {self.token}", "Accept": "application/json"}

    def http_timeout(self, timeout_ms: int | None) -> float:
        if self.timeout is not None:
            return self.timeout
        if timeout_ms is not None:
            return timeout_ms / 1000.0 + 15.0
        return DEFAULT_HTTP_TIMEOUT

    @property
    def call_url(self) -> str:
        return f"{self.base_url}/api/v1/call"

    @property
    def agents_url(self) -> str:
        return f"{self.base_url}/api/v1/agents"

    @property
    def health_url(self) -> str:
        return f"{self.base_url}/health"


def _build_call_body(
    function: str,
    *,
    args: Sequence[Any] | None = None,
    items: Sequence[Sequence[Any]] | None = None,
    agent: str | None = None,
    tab_id: int | None = None,
    timeout_ms: int | None = None,
) -> dict[str, Any]:
    if not isinstance(function, str) or not function.strip():
        raise ValueError("function 必须是非空字符串")
    body: dict[str, Any] = {"function": function}
    if args is not None:
        body["args"] = list(args)
    if items is not None:
        body["items"] = list(items)
    if agent is not None:
        body["agent"] = agent
    if tab_id is not None:
        body["tab_id"] = tab_id
    if timeout_ms is not None:
        body["timeout_ms"] = timeout_ms
    return body


def _normalize_items(items: Iterable[Sequence[Any]]) -> list[list[Any]]:
    normalized: list[list[Any]] = []
    for idx, item in enumerate(items):
        if isinstance(item, (str, bytes)) or not isinstance(item, Iterable):
            raise ValueError(f"items[{idx}] 必须是参数序列（如 ['a', 'k']），不能是字符串或标量")
        normalized.append(list(item))
    return normalized


def _error_envelope(payload: Any, status_code: int) -> JsrpcError:
    err = payload.get("error") if isinstance(payload, dict) else None
    code = str(err.get("code")) if isinstance(err, dict) and err.get("code") else ""
    message = str(err.get("message")) if isinstance(err, dict) and err.get("message") else ""
    if not code:
        code = "UNAUTHORIZED" if status_code == 401 else f"HTTP_{status_code}"
    if not message:
        message = f"relay 返回 HTTP {status_code}"
    if status_code == 401 or code == "UNAUTHORIZED":
        return AuthenticationError(message, code=code)
    return RemoteError(code, message, status_code=status_code)


def _check_response(response: httpx.Response, what: str) -> dict[str, Any]:
    try:
        payload = response.json()
    except ValueError:
        payload = None
    if response.status_code >= 400:
        raise _error_envelope(payload, response.status_code)
    if not isinstance(payload, dict):
        raise TransportError(f"{what} 返回了非 JSON 对象响应 (HTTP {response.status_code})")
    return payload


def _parse_single(payload: dict[str, Any], status_code: int) -> Any:
    if payload.get("ok") is not True:
        raise _error_envelope(payload, status_code)
    return payload.get("result")


def _parse_batch(payload: dict[str, Any], status_code: int) -> list[BatchOutcome]:
    if payload.get("ok") is not True:
        raise _error_envelope(payload, status_code)
    raw = payload.get("results")
    if not isinstance(raw, list):
        raise TransportError("批量响应缺少 results 数组")
    outcomes: list[BatchOutcome] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict) or "ok" not in item:
            raise TransportError(f"批量响应第 {idx} 项格式不正确")
        if item.get("ok") is True:
            outcomes.append(BatchOutcome(ok=True, value=item.get("value")))
        else:
            err = item.get("error") if isinstance(item.get("error"), dict) else {}
            outcomes.append(
                BatchOutcome(
                    ok=False,
                    error=RemoteError(
                        str(err.get("code") or "PAGE_ERROR"),
                        str(err.get("message") or ""),
                    ),
                )
            )
    return outcomes


def _finish_batch(
    outcomes: list[BatchOutcome], function: str, raise_on_error: bool
) -> list[Any] | list[BatchOutcome]:
    if raise_on_error:
        if any(not item.ok for item in outcomes):
            raise BatchError(outcomes, function=function)
        return [item.value for item in outcomes]
    return outcomes


def _parse_agents(payload: dict[str, Any]) -> list[AgentInfo]:
    raw = payload.get("agents")
    if not isinstance(raw, list):
        raise TransportError("agents 响应缺少 agents 数组")
    return [AgentInfo.from_dict(item) for item in raw if isinstance(item, dict)]


def _parse_health(payload: dict[str, Any]) -> Health:
    try:
        agents = int(payload.get("agents") or 0)
    except (TypeError, ValueError):
        agents = 0
    return Health(
        status=str(payload.get("status") or ""),
        agents=agents,
        version=str(payload.get("version") or ""),
    )


def _wrap_transport_error(exc: Exception, base_url: str) -> TransportError:
    if isinstance(exc, httpx.TimeoutException):
        return TransportError(f"请求 relay 超时: {exc}")
    return TransportError(f"无法连接 relay ({base_url}): {exc}")


class JsrpcClient:
    """Synchronous chromeJSRPC client.

    >>> with JsrpcClient("http://127.0.0.1:8899", token="secret") as client:
    ...     client.call("aesEncrypt", "hello", "key")
    """

    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        *,
        timeout: float | None = None,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._cfg = _Config(base_url, token, timeout)
        self._client = httpx.Client(
            timeout=timeout if timeout is not None else DEFAULT_HTTP_TIMEOUT,
            transport=transport,
        )

    def __enter__(self) -> "JsrpcClient":
        return self

    def __exit__(self, *exc_info: object) -> None:
        self.close()

    def close(self) -> None:
        self._client.close()

    def _post_call(self, body: dict[str, Any], timeout_ms: int | None) -> httpx.Response:
        headers = self._cfg.auth_headers()
        try:
            return self._client.post(
                self._cfg.call_url,
                json=body,
                headers=headers,
                timeout=self._cfg.http_timeout(timeout_ms),
            )
        except httpx.HTTPError as exc:
            raise _wrap_transport_error(exc, self._cfg.base_url) from exc

    def _get(self, url: str, *, auth: bool) -> httpx.Response:
        headers = self._cfg.auth_headers() if auth else {"Accept": "application/json"}
        try:
            return self._client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            raise _wrap_transport_error(exc, self._cfg.base_url) from exc

    def call(
        self,
        function: str,
        *args: Any,
        agent: str | None = None,
        tab_id: int | None = None,
        timeout_ms: int | None = None,
    ) -> Any:
        """Invoke ``function`` on the target page with positional ``args``."""
        body = _build_call_body(
            function, args=args, agent=agent, tab_id=tab_id, timeout_ms=timeout_ms
        )
        response = self._post_call(body, timeout_ms)
        return _parse_single(_check_response(response, "call"), response.status_code)

    def batch(
        self,
        function: str,
        items: Iterable[Sequence[Any]],
        *,
        raise_on_error: bool = True,
        agent: str | None = None,
        tab_id: int | None = None,
        timeout_ms: int | None = None,
    ) -> list[Any] | list[BatchOutcome]:
        """Invoke ``function`` once per item in a single round-trip.

        With ``raise_on_error=True`` (default) returns the list of values, or
        raises :class:`BatchError` if any item failed. With
        ``raise_on_error=False`` always returns ``list[BatchOutcome]``.
        """
        body = _build_call_body(
            function,
            items=_normalize_items(items),
            agent=agent,
            tab_id=tab_id,
            timeout_ms=timeout_ms,
        )
        response = self._post_call(body, timeout_ms)
        outcomes = _parse_batch(_check_response(response, "call"), response.status_code)
        return _finish_batch(outcomes, function, raise_on_error)

    def agents(self) -> list[AgentInfo]:
        """List extension agents connected to the relay."""
        response = self._get(self._cfg.agents_url, auth=True)
        return _parse_agents(_check_response(response, "agents"))

    def health(self) -> Health:
        """Query relay health (no authentication required)."""
        response = self._get(self._cfg.health_url, auth=False)
        return _parse_health(_check_response(response, "health"))


class AsyncJsrpcClient:
    """Asynchronous chromeJSRPC client built on ``httpx.AsyncClient``."""

    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        *,
        timeout: float | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._cfg = _Config(base_url, token, timeout)
        self._client = httpx.AsyncClient(
            timeout=timeout if timeout is not None else DEFAULT_HTTP_TIMEOUT,
            transport=transport,
        )

    async def __aenter__(self) -> "AsyncJsrpcClient":
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        await self.aclose()

    async def aclose(self) -> None:
        await self._client.aclose()

    async def _post_call(self, body: dict[str, Any], timeout_ms: int | None) -> httpx.Response:
        headers = self._cfg.auth_headers()
        try:
            return await self._client.post(
                self._cfg.call_url,
                json=body,
                headers=headers,
                timeout=self._cfg.http_timeout(timeout_ms),
            )
        except httpx.HTTPError as exc:
            raise _wrap_transport_error(exc, self._cfg.base_url) from exc

    async def _get(self, url: str, *, auth: bool) -> httpx.Response:
        headers = self._cfg.auth_headers() if auth else {"Accept": "application/json"}
        try:
            return await self._client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            raise _wrap_transport_error(exc, self._cfg.base_url) from exc

    async def call(
        self,
        function: str,
        *args: Any,
        agent: str | None = None,
        tab_id: int | None = None,
        timeout_ms: int | None = None,
    ) -> Any:
        """Invoke ``function`` on the target page with positional ``args``."""
        body = _build_call_body(
            function, args=args, agent=agent, tab_id=tab_id, timeout_ms=timeout_ms
        )
        response = await self._post_call(body, timeout_ms)
        return _parse_single(_check_response(response, "call"), response.status_code)

    async def batch(
        self,
        function: str,
        items: Iterable[Sequence[Any]],
        *,
        raise_on_error: bool = True,
        agent: str | None = None,
        tab_id: int | None = None,
        timeout_ms: int | None = None,
    ) -> list[Any] | list[BatchOutcome]:
        """Invoke ``function`` once per item in a single round-trip."""
        body = _build_call_body(
            function,
            items=_normalize_items(items),
            agent=agent,
            tab_id=tab_id,
            timeout_ms=timeout_ms,
        )
        response = await self._post_call(body, timeout_ms)
        outcomes = _parse_batch(_check_response(response, "call"), response.status_code)
        return _finish_batch(outcomes, function, raise_on_error)

    async def agents(self) -> list[AgentInfo]:
        """List extension agents connected to the relay."""
        response = await self._get(self._cfg.agents_url, auth=True)
        return _parse_agents(_check_response(response, "agents"))

    async def health(self) -> Health:
        """Query relay health (no authentication required)."""
        response = await self._get(self._cfg.health_url, auth=False)
        return _parse_health(_check_response(response, "health"))


__all__ = ["JsrpcClient", "AsyncJsrpcClient", "JsrpcError"]
