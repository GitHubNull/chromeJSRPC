"""Deterministic expectations for the chromeJSRPC test range.

Mirrors test/static/js/range-crypto.js (encode) and test/static/js/app.js
(encodeAsync). Keep vectors in sync with test/README.md.
"""

from __future__ import annotations

import base64
import urllib.parse


def js_encode_uri_component(text: str) -> str:
    """Mirror JS encodeURIComponent for the characters used by the range."""
    return urllib.parse.quote(text, safe="-_.!~*'()")


def range_encode(data: object, key: object) -> str:
    text = js_encode_uri_component(str(data)) + "|" + js_encode_uri_component(str(key))
    raw = bytes(ord(ch) ^ 0x5A for ch in text)
    return base64.b64encode(raw).decode("ascii")


def expected_encrypt(data: object, key: object) -> str:
    return "enc:" + range_encode(data, key)


def expected_encode_async(data: object) -> str:
    return "async:" + base64.b64encode(str(data).encode("utf-8")).decode("ascii")


def expected_strict_tag(data: object) -> str:
    return "strict:" + range_encode(data, "tag")


def expected_order_signature(order_id: object, amount: object) -> str:
    return "sig:" + range_encode(f"{order_id}:{amount}", "order")
