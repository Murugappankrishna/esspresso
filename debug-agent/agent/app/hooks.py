from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from strands.hooks import (
    BeforeInvocationEvent,
    BeforeModelCallEvent,
    BeforeToolCallEvent,
    HookProvider,
    HookRegistry,
)

logger = logging.getLogger(__name__)


class MaxTurnsExceededError(RuntimeError):
    """Raised when an agent exceeds the hard maximum model turns."""


class MaxTurnsGuardrail(HookProvider):
    """Uber-style anti-rabbit-hole guardrail with graceful wrap-up.

    - Up to ``max_turns - 1`` turns: normal tool use is allowed.
    - Once ``turns_used >= max_turns - 1``: ``BeforeToolCallEvent`` cancels any new
      tool calls and instructs the model to immediately produce its final summary
      instead of crashing the entire Graph.
    - Hard ceiling at ``max_turns + 1`` raises ``MaxTurnsExceededError``.
    """

    def __init__(self, max_turns: int = 10, agent_label: str = "agent") -> None:
        if max_turns < 2:
            raise ValueError("max_turns must be >= 2")
        self.max_turns = max_turns
        self.agent_label = agent_label
        self.turns_used = 0

    def register_hooks(self, registry: HookRegistry, **kwargs: Any) -> None:
        registry.add_callback(BeforeInvocationEvent, self._on_before_invocation)
        registry.add_callback(BeforeModelCallEvent, self._on_before_model_call)
        registry.add_callback(BeforeToolCallEvent, self._on_before_tool_call)

    def _on_before_invocation(self, event: BeforeInvocationEvent) -> None:
        self.turns_used = 0

    def _on_before_model_call(self, event: BeforeModelCallEvent) -> None:
        self.turns_used += 1
        if self.turns_used > self.max_turns:
            msg = (
                f"[{self.agent_label}] Exceeded hard max_turns={self.max_turns} guardrail; "
                "halting to prevent an infinite investigation loop."
            )
            logger.warning(msg)
            raise MaxTurnsExceededError(msg)

    def _on_before_tool_call(self, event: BeforeToolCallEvent) -> None:
        if self.turns_used >= self.max_turns - 1:
            logger.info(
                "[%s] Reached tool budget at turn %d/%d; asking model to wrap up.",
                self.agent_label,
                self.turns_used,
                self.max_turns,
            )
            event.cancel_tool = (
                f"Tool budget reached (turn {self.turns_used}/{self.max_turns}). "
                "Do NOT call any more tools. Immediately write your final concise findings "
                "using the evidence you have already collected."
            )


class _ModelBucket:
    def __init__(self) -> None:
        self.lock = asyncio.Lock()
        self.last_call_ts = 0.0


_MODEL_BUCKETS: dict[str, _ModelBucket] = {}


class RpmPacerHook(HookProvider):
    """Smooths concurrent model calls per model_id so parallel subagents stay under RPM limits."""

    def __init__(self, model_id: str, rpm_limit: int = 12) -> None:
        self.model_id = model_id
        self.min_interval = 60.0 / max(1, rpm_limit)

    def register_hooks(self, registry: HookRegistry, **kwargs: Any) -> None:
        registry.add_callback(BeforeModelCallEvent, self._on_before_model_call)

    async def _on_before_model_call(self, event: BeforeModelCallEvent) -> None:
        bucket = _MODEL_BUCKETS.setdefault(self.model_id, _ModelBucket())
        async with bucket.lock:
            now = time.monotonic()
            wait = self.min_interval - (now - bucket.last_call_ts)
            if wait > 0:
                await asyncio.sleep(wait)
            bucket.last_call_ts = time.monotonic()
