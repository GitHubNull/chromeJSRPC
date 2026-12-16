"""Lightweight data models returned by the chromeJSRPC SDK."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .errors import RemoteError


@dataclass
class BatchOutcome:
    """Result of one item in a batch call."""

    ok: bool
    value: Any = None
    error: RemoteError | None = None


@dataclass
class AgentFunction:
    """A function registered inside a connected extension."""

    name: str
    description: str = ""
    url_pattern: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AgentFunction":
        return cls(
            name=str(data.get("name") or ""),
            description=str(data.get("description") or ""),
            url_pattern=str(data.get("url_pattern") or ""),
        )


@dataclass
class AgentInfo:
    """An extension agent currently connected to the relay."""

    id: str
    name: str
    version: str = ""
    connected_at_ms: int = 0
    functions: list[AgentFunction] = field(default_factory=list)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "AgentInfo":
        raw_functions = data.get("functions")
        functions = [
            AgentFunction.from_dict(item)
            for item in raw_functions
            if isinstance(item, dict)
        ] if isinstance(raw_functions, list) else []
        return cls(
            id=str(data.get("id") or ""),
            name=str(data.get("name") or ""),
            version=str(data.get("version") or ""),
            connected_at_ms=int(data.get("connected_at_ms") or 0),
            functions=functions,
        )


@dataclass
class Health:
    """Response of ``GET /health``."""

    status: str
    agents: int = 0
    version: str = ""
