"""Calls to the external vision model, with a spending limit and a cache.

Nothing is sent without a key, with the switch off, or when the budget of the day cannot be
checked: a failure here only means that nothing was read.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import httpx
import redis

from app.core.config import settings

logger = logging.getLogger(__name__)

_URL = "https://api.openai.com/v1/responses"
_TIMEOUT_S = 40.0
_CACHE_SECONDS = 60 * 60 * 24 * 90
_DAY_SECONDS = 60 * 60 * 48
_MAX_OUTPUT_TOKENS = 4000
# US dollars per million tokens, input and output (December 2026)
_PRICES = {"gpt-6-luna": (0.10, 0.50)}
_UNKNOWN_PRICE = (10.0, 50.0)


class VisionUnavailableError(RuntimeError):
    """The model cannot be used now. The message is a code for the interface."""


@dataclass
class VisionUsage:
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    cached: int = 0
    failed: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {
            "model": settings.vision_model,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "cost_usd": round(self.cost_usd, 5),
            "cached_requests": self.cached,
            "failed_requests": self.failed,
        }


@dataclass
class VisionClient:
    """Reads pictures and answers with JSON that follows a schema."""

    usage: VisionUsage = field(default_factory=VisionUsage)

    def __post_init__(self) -> None:
        if not settings.vision_enabled:
            raise VisionUnavailableError("disabled")
        if not settings.openai_api_key:
            raise VisionUnavailableError("no_key")
        self._redis: Any = redis.Redis.from_url(settings.redis_url, socket_timeout=3)
        self._day = f"vision:spent:{datetime.now(UTC):%Y-%m-%d}"
        self._check_budget()

    def _check_budget(self) -> None:
        try:
            spent = float(self._redis.get(self._day) or 0)
        except redis.RedisError as exc:
            raise VisionUnavailableError("budget_unknown") from exc
        if spent >= settings.vision_daily_budget_usd:
            raise VisionUnavailableError("daily_limit")
        if self.usage.cost_usd >= settings.vision_plan_budget_usd:
            raise VisionUnavailableError("plan_limit")

    def read(
        self, picture: bytes, instructions: str, schema: dict[str, Any], version: str
    ) -> dict[str, Any] | None:
        """Answer about a PNG picture, or None when it could not be read."""
        model = settings.vision_model
        key = (
            "vision:answer:"
            + hashlib.sha256(b"|".join([model.encode(), version.encode(), picture])).hexdigest()
        )
        try:
            stored = self._redis.get(key)
        except redis.RedisError:
            stored = None
        if stored:
            self.usage.cached += 1
            return dict(json.loads(stored))

        self._check_budget()
        answer = self._ask(model, picture, instructions, schema)
        if answer is None:
            self.usage.failed += 1
            return None
        try:
            self._redis.set(key, json.dumps(answer), ex=_CACHE_SECONDS)
        except redis.RedisError:
            logger.warning("The answer of the vision model could not be cached")
        return answer

    def _ask(
        self, model: str, picture: bytes, instructions: str, schema: dict[str, Any]
    ) -> dict[str, Any] | None:
        body = {
            "model": model,
            "reasoning": {"effort": "none"},
            "store": False,
            "max_output_tokens": _MAX_OUTPUT_TOKENS,
            "input": [
                {
                    "role": "user",
                    "content": [
                        {"type": "input_text", "text": instructions},
                        {
                            "type": "input_image",
                            "image_url": "data:image/png;base64,"
                            + base64.b64encode(picture).decode(),
                            "detail": "original",
                        },
                    ],
                }
            ],
            "text": {
                "format": {
                    "type": "json_schema",
                    "name": "answer",
                    "strict": True,
                    "schema": schema,
                }
            },
        }
        try:
            response = httpx.post(
                _URL,
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json=body,
                timeout=_TIMEOUT_S,
            )
            response.raise_for_status()
            data = response.json()
            self._charge(model, data.get("usage") or {})
            if data.get("status") != "completed":
                logger.warning("The vision model did not finish: %s", data.get("status"))
                return None
            text = _text_of(data.get("output") or [])
            answer = json.loads(text)
        except httpx.HTTPStatusError as exc:
            logger.warning("The vision model answered %s", exc.response.status_code)
            return None
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("The vision model could not be read: %s", type(exc).__name__)
            return None
        return answer if isinstance(answer, dict) else None

    def _charge(self, model: str, used: dict[str, Any]) -> None:
        tokens_in, tokens_out = int(used.get("input_tokens", 0)), int(used.get("output_tokens", 0))
        price_in, price_out = _PRICES.get(model, _UNKNOWN_PRICE)
        cost = (tokens_in * price_in + tokens_out * price_out) / 1e6
        self.usage.input_tokens += tokens_in
        self.usage.output_tokens += tokens_out
        self.usage.cost_usd += cost
        try:
            self._redis.incrbyfloat(self._day, cost)
            self._redis.expire(self._day, _DAY_SECONDS)
        except redis.RedisError:
            logger.warning("The cost of the vision model could not be recorded")


def _text_of(output: Sequence[dict[str, Any]]) -> str:
    """Text of the answer. A refusal has no text and is not valid JSON."""
    return "".join(
        str(part.get("text", ""))
        for item in output
        if item.get("type") == "message"
        for part in item.get("content") or []
        if part.get("type") == "output_text"
    )
