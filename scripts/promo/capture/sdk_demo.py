"""Run real chromeJSRPC SDK calls against the promo stack and dump results as JSON."""

from __future__ import annotations

import json
import sys

from chrome_jsrpc import JsrpcClient


def outcome_dict(outcome):
    if outcome.ok:
        return {"ok": True, "value": outcome.value}
    return {
        "ok": False,
        "error": {
            "code": outcome.error.code if outcome.error else "ERROR",
            "message": outcome.error.message if outcome.error else "",
        },
    }


def main() -> None:
    url, token, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    data = {}
    with JsrpcClient(url, token=token) as client:
        data["single"] = client.call("rangeEncrypt", "hello", "k1")
        data["single_args"] = ["hello", "k1"]
        batch_items = [["order-1001", "k1"], ["order-1002", "k1"], ["order-1003", "k1"]]
        data["batch_items"] = batch_items
        data["batch"] = client.batch("rangeEncrypt", batch_items)
        isolation_items = [[10], [0], [5]]
        data["isolation_items"] = isolation_items
        data["isolation"] = [
            outcome_dict(item)
            for item in client.batch("rangeCheckedDiv", isolation_items, raise_on_error=False)
        ]
        data["async"] = client.call("rangeEncryptAsync", "世界-ok")
    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
    print(f"PROMO_SDK_OK {out_path}")


if __name__ == "__main__":
    main()
