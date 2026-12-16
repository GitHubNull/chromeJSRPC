"""Exception hierarchy for the chromeJSRPC SDK."""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .models import BatchOutcome


class JsrpcError(Exception):
    """Base class for all SDK errors."""


class TransportError(JsrpcError):
    """Network failure, request timeout, or malformed relay response."""


class AuthenticationError(JsrpcError):
    """Relay rejected the token (HTTP 401) or no token was configured."""

    def __init__(self, message: str, code: str = "UNAUTHORIZED") -> None:
        super().__init__(message)
        self.code = code


class RemoteError(JsrpcError):
    """The relay or the target page reported an error."""

    def __init__(self, code: str, message: str, status_code: int | None = None) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.status_code = status_code


class BatchError(JsrpcError):
    """Raised by ``batch(..., raise_on_error=True)`` when any item failed."""

    def __init__(self, outcomes: "list[BatchOutcome]", function: str = "") -> None:
        self.outcomes = outcomes
        self.function = function
        failed = [(i, o) for i, o in enumerate(outcomes) if not o.ok]
        summary = "; ".join(
            f"[{i}] {o.error.code if o.error else 'ERROR'}: {o.error.message if o.error else ''}"
            for i, o in failed[:3]
        )
        if len(failed) > 3:
            summary += f" ... 其余 {len(failed) - 3} 项略"
        target = f"「{function}」" if function else ""
        super().__init__(f"批量调用{target}有 {len(failed)}/{len(outcomes)} 项失败: {summary}")
