"""Python SDK for chromeJSRPC: call page JS functions via jsrpc-relay."""

from .client import AsyncJsrpcClient, JsrpcClient
from .errors import (
    AuthenticationError,
    BatchError,
    JsrpcError,
    RemoteError,
    TransportError,
)
from .models import AgentFunction, AgentInfo, BatchOutcome, Health

__version__ = "0.2.0"

__all__ = [
    "JsrpcClient",
    "AsyncJsrpcClient",
    "JsrpcError",
    "TransportError",
    "AuthenticationError",
    "RemoteError",
    "BatchError",
    "BatchOutcome",
    "AgentInfo",
    "AgentFunction",
    "Health",
    "__version__",
]
