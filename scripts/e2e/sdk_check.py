"""SDK acceptance checks run by scripts/e2e/run_e2e.mjs against the real stack.

Usage:
  uv run --project src/sdk python scripts/e2e/sdk_check.py \
      --url http://127.0.0.1:PORT --token TOKEN --tab-blue TAB_ID

Covers: health/agents, backend session + orders through page functions, path +
expression modes, batch ordering, per-item failure isolation, serialization
edges, strict CSP, iframe limitation, timeout, multi-tab selection, async client.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys

from chrome_jsrpc import AsyncJsrpcClient, BatchError, JsrpcClient, RemoteError
from range_expect import (
    expected_encode_async,
    expected_encrypt,
    expected_order_signature,
    expected_strict_tag,
)

EXPECTED_FUNCTIONS = (
    "rangeEncrypt",
    "rangeEncryptAsync",
    "rangeCheckedDiv",
    "rangeRejectAsync",
    "rangeDelay",
    "rangeSerialize",
    "authLogin",
    "authMe",
    "checkoutSubmit",
    "strictTag",
    "strictExpr",
    "frameWhere",
    "frameChildOnly",
    "tabActive",
    "tabOrder",
    "vaultRsa",
    "vaultLogin",
)

MISSING_TAB_ID = 999_999_999


def expect_remote_error(fn, code: str, status: int, message_part: str | None = None) -> RemoteError:
    try:
        fn()
    except RemoteError as exc:
        assert exc.code == code, exc
        assert exc.status_code == status, exc
        if message_part is not None:
            assert message_part in exc.message, exc
        return exc
    raise AssertionError(f"expected RemoteError {code}/{status}")


def check_sync(base_url: str, token: str, tab_blue: int) -> dict:
    with JsrpcClient(base_url, token=token) as client:
        health = client.health()
        assert health.status == "ok", health
        assert health.agents >= 1, health

        agents = client.agents()
        names = {fn.name for agent in agents for fn in agent.functions}
        missing = [name for name in EXPECTED_FUNCTIONS if name not in names]
        assert not missing, f"missing registered functions: {missing}"

        me_before = client.call("authMe")
        assert me_before == {"status": 200, "ok": True, "user": None}, me_before
        login_ok = client.call("authLogin", "demo", "range-pass")
        assert login_ok == {"status": 200, "ok": True, "user": "demo"}, login_ok
        me_after = client.call("authMe")
        assert me_after == {"status": 200, "ok": True, "user": "demo"}, me_after
        login_bad = client.call("authLogin", "demo", "wrong")
        assert login_bad.get("status") == 401 and login_bad.get("ok") is False, login_bad
        assert login_bad.get("error", {}).get("code") == "BAD_CREDENTIALS", login_bad

        single = client.call("rangeEncrypt", "hello", "k1")
        assert single == expected_encrypt("hello", "k1"), single
        encoded = client.call("rangeEncryptAsync", "世界-ok")
        assert encoded == expected_encode_async("世界-ok"), encoded

        pairs = [(f"item-{i}", "key") for i in range(50)]
        values = client.batch("rangeEncrypt", [[d, k] for d, k in pairs])
        assert values == [expected_encrypt(d, k) for d, k in pairs], "batch values mismatch"

        outcomes = client.batch("rangeCheckedDiv", [[5], [0], [2]], raise_on_error=False)
        assert [o.ok for o in outcomes] == [True, False, True], outcomes
        assert outcomes[0].value == 20 and outcomes[0].error is None, outcomes[0]
        assert outcomes[1].value is None and outcomes[1].error is not None, outcomes[1]
        assert outcomes[1].error.code == "PAGE_ERROR", outcomes[1].error
        assert "zero not allowed" in outcomes[1].error.message, outcomes[1].error
        assert outcomes[2].value == 50, outcomes[2]

        expect_remote_error(
            lambda: client.call("rangeCheckedDiv", 0), "PAGE_ERROR", 422, "zero not allowed"
        )

        try:
            client.batch("rangeCheckedDiv", [[5], [0], [2]])
            raise AssertionError("expected BatchError")
        except BatchError as exc:
            assert exc.function == "rangeCheckedDiv", exc.function
            assert len(exc.outcomes) == 3 and exc.outcomes[1].ok is False, exc.outcomes

        expect_remote_error(lambda: client.call("rangeRejectAsync"), "PAGE_ERROR", 422, "async-boom")

        assert client.call("rangeSerialize", "undefined") is None
        assert client.call("rangeSerialize", "func") is None
        assert client.call("rangeSerialize", "symbol") is None
        assert client.call("rangeSerialize", "bigint") == "9007199254740993"
        mixed = client.call("rangeSerialize", "mixed")
        assert mixed == {
            "ok": True,
            "big": "12345678901234567890",
            "date": "2026-01-02T03:04:05.000Z",
            "nan": None,
            "inf": None,
        }, mixed
        assert client.call("rangeSerialize", "unicode") == "中文-😀-range"
        expect_remote_error(
            lambda: client.call("rangeSerialize", "circular"), "PAGE_SERIALIZATION", 422
        )

        assert client.call("strictTag", "csp-ok") == expected_strict_tag("csp-ok")
        expect_remote_error(lambda: client.call("strictExpr", 2, 3), "INVALID_CODE", 422)

        assert client.call("frameWhere") == "top"
        expect_remote_error(lambda: client.call("frameChildOnly"), "FUNCTION_NOT_FOUND", 404)

        assert client.call("tabActive") == "tab:red"
        assert client.call("tabActive", tab_id=tab_blue) == "tab:blue"
        expect_remote_error(
            lambda: client.call("tabActive", tab_id=MISSING_TAB_ID), "TAB_NOT_FOUND", 404
        )
        assert client.call("tabOrder") == "tab:yellow"

        expect_remote_error(
            lambda: client.call("rangeDelay", 1500, "late", timeout_ms=300), "TIMEOUT", 504
        )
        assert client.call("rangeEncrypt", "after-timeout", "k") == expected_encrypt(
            "after-timeout", "k"
        )

        sig1 = expected_order_signature("ord-e2e-1", 3)
        order1 = client.call("checkoutSubmit", "ord-e2e-1", 3)
        assert order1 == {
            "status": 200,
            "ok": True,
            "orderId": "ord-e2e-1",
            "signature": sig1,
        }, order1

        vault_cipher = client.call("vaultRsa", "Vault#2026")
        assert isinstance(vault_cipher, str) and re.fullmatch(r"[0-9a-f]{512}", vault_cipher), vault_cipher
        vault_cipher_again = client.call("vaultRsa", "Vault#2026")
        assert (
            isinstance(vault_cipher_again, str)
            and re.fullmatch(r"[0-9a-f]{512}", vault_cipher_again)
            and vault_cipher_again != vault_cipher
        ), "RSA PKCS#1 v1.5 padding should be random"
        vault_wrong_cipher = client.call("vaultRsa", "wrong-pass")
        assert isinstance(vault_wrong_cipher, str) and len(vault_wrong_cipher) == 512, vault_wrong_cipher
        vault_batch = client.batch("vaultRsa", [["Vault#2026"], ["batch-pass"]])
        assert len(vault_batch) == 2 and all(
            isinstance(item, str) and re.fullmatch(r"[0-9a-f]{512}", item) for item in vault_batch
        ), vault_batch
        vault_login = client.call("vaultLogin")
        assert vault_login == {"status": 200, "ok": True, "user": "vault-user"}, vault_login

        expect_remote_error(lambda: client.call("noSuchFunction"), "FUNCTION_NOT_FOUND", 404)

        return {
            "health": health.__dict__,
            "agents": [agent.name for agent in agents],
            "registered": len(names),
            "single": single,
            "encoded": encoded,
            "batch_count": len(values),
            "outcomes": [o.ok for o in outcomes],
            "orders": {"ord-e2e-1": sig1},
            "vault": {
                "cipher": vault_cipher,
                "wrongCipher": vault_wrong_cipher,
                "cipherLength": len(vault_cipher),
                "batchCount": len(vault_batch),
                "login": vault_login,
            },
        }


async def check_async(base_url: str, token: str) -> dict:
    async with AsyncJsrpcClient(base_url, token=token) as client:
        health = await client.health()
        assert health.status == "ok", health

        value = await client.call("rangeEncrypt", "async-hello", "k2")
        assert value == expected_encrypt("async-hello", "k2"), value

        items = [[f"a-{i}", "kk"] for i in range(10)]
        values = await client.batch("rangeEncrypt", items)
        assert values == [expected_encrypt(d, k) for d, k in items], "async batch mismatch"

        sig2 = expected_order_signature("ord-e2e-2", 5)
        order2 = await client.call("checkoutSubmit", "ord-e2e-2", 5)
        assert order2 == {
            "status": 200,
            "ok": True,
            "orderId": "ord-e2e-2",
            "signature": sig2,
        }, order2

        outcomes = await client.batch("rangeCheckedDiv", [[4], [0]], raise_on_error=False)
        assert [o.ok for o in outcomes] == [True, False], outcomes
        assert outcomes[0].value == 25, outcomes[0]
        return {
            "async_single": value,
            "async_batch_count": len(values),
            "orders": {"ord-e2e-2": sig2},
        }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", required=True)
    parser.add_argument("--token", required=True)
    parser.add_argument("--tab-blue", required=True, type=int)
    args = parser.parse_args()
    summary = {
        "sync": check_sync(args.url, args.token, args.tab_blue),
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
