"""SDK acceptance checks run by scripts/e2e/run_e2e.mjs against the real stack.

Usage:
  uv run --project src/sdk python scripts/e2e/sdk_check.py --url http://127.0.0.1:PORT --token TOKEN

Covers: health, agents, single call (path + expression mode), batch ordering,
per-item failure isolation, BatchError, RemoteError mapping, AsyncJsrpcClient.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import json
import sys
import urllib.parse

from chrome_jsrpc import (
    AsyncJsrpcClient,
    BatchError,
    JsrpcClient,
    RemoteError,
)


def js_encode_uri_component(text: str) -> str:
    """Mirror JS encodeURIComponent for the characters our fixture uses."""
    return urllib.parse.quote(text, safe="-_.!~*'()")


def expected_encrypt(data: str, key: str) -> str:
    text = js_encode_uri_component(data) + "|" + js_encode_uri_component(key)
    raw = bytes((ord(ch) ^ 0x5A) for ch in text)
    return "enc:" + base64.b64encode(raw).decode("ascii")


def expected_encode_async(data: str) -> str:
    return "async:" + base64.b64encode(data.encode("utf-8")).decode("ascii")


def check_sync(base_url: str, token: str) -> dict:
    with JsrpcClient(base_url, token=token) as client:
        health = client.health()
        assert health.status == "ok", health
        assert health.agents >= 1, health

        agents = client.agents()
        assert len(agents) >= 1, agents
        names = {fn.name for agent in agents for fn in agent.functions}
        for expected in ("demoEncrypt", "demoEncodeAsync", "demoCheckedDiv"):
            assert expected in names, f"missing function {expected} in {sorted(names)}"

        single = client.call("demoEncrypt", "hello", "k1")
        assert single == expected_encrypt("hello", "k1"), single

        encoded = client.call("demoEncodeAsync", "世界-ok")
        assert encoded == expected_encode_async("世界-ok"), encoded

        pairs = [(f"item-{i}", "key") for i in range(50)]
        values = client.batch("demoEncrypt", [[d, k] for d, k in pairs])
        assert values == [expected_encrypt(d, k) for d, k in pairs], "batch values mismatch"

        outcomes = client.batch("demoCheckedDiv", [[5], [0], [2]], raise_on_error=False)
        assert [o.ok for o in outcomes] == [True, False, True], outcomes
        assert outcomes[0].value == 20 and outcomes[0].error is None, outcomes[0]
        assert outcomes[1].value is None and outcomes[1].error is not None, outcomes[1]
        assert outcomes[1].error.code == "PAGE_ERROR", outcomes[1].error
        assert "zero not allowed" in outcomes[1].error.message, outcomes[1].error
        assert outcomes[2].value == 50, outcomes[2]

        try:
            client.batch("demoCheckedDiv", [[5], [0], [2]])
            raise AssertionError("expected BatchError")
        except BatchError as exc:
            assert exc.function == "demoCheckedDiv", exc.function
            assert len(exc.outcomes) == 3 and exc.outcomes[1].ok is False, exc.outcomes

        try:
            client.call("noSuchFunction")
            raise AssertionError("expected RemoteError")
        except RemoteError as exc:
            assert exc.code == "FUNCTION_NOT_FOUND", exc
            assert exc.status_code == 404, exc

        return {
            "health": health.__dict__,
            "agents": [agent.name for agent in agents],
            "single": single,
            "encoded": encoded,
            "batch_count": len(values),
            "outcomes": [o.ok for o in outcomes],
        }


async def check_async(base_url: str, token: str) -> dict:
    async with AsyncJsrpcClient(base_url, token=token) as client:
        health = await client.health()
        assert health.status == "ok", health

        value = await client.call("demoEncrypt", "async-hello", "k2")
        assert value == expected_encrypt("async-hello", "k2"), value

        items = [[f"a-{i}", "kk"] for i in range(10)]
        values = await client.batch("demoEncrypt", items)
        assert values == [expected_encrypt(d, k) for d, k in items], "async batch mismatch"

        outcomes = await client.batch("demoCheckedDiv", [[4], [0]], raise_on_error=False)
        assert [o.ok for o in outcomes] == [True, False], outcomes
        assert outcomes[0].value == 25, outcomes[0]
        return {"async_single": value, "async_batch_count": len(values)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--token", required=True)
    args = parser.parse_args()
    summary = {
        "sync": check_sync(args.url, args.token),
        "async": asyncio.run(check_async(args.url, args.token)),
    }
    print("E2E_SDK_OK " + json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - surfaced to run_e2e.mjs
        print(f"E2E_SDK_FAIL: {type(exc).__name__}: {exc}", file=sys.stderr)
        sys.exit(1)
