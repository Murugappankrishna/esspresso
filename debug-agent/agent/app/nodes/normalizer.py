from __future__ import annotations

import base64
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

from strands.agent.agent_result import AgentResult
from strands.multiagent.base import MultiAgentBase, MultiAgentResult, NodeResult, Status
from strands.telemetry.metrics import EventLoopMetrics
from strands.types.content import ContentBlock, Message

UUID_RE = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)
DATA_URL_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp|gif);base64,(.+)$", re.DOTALL)


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except ValueError:
        return None


def decode_screenshot_blocks(screenshots: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Strip raw base64 dataUrls into native Strands image ContentBlocks + compact metadata."""
    image_blocks: list[dict[str, Any]] = []
    metadata: list[dict[str, Any]] = []

    for shot in screenshots[:3]:  # Cap to 3 screenshots for vision context
        filename = shot.get("filename", "screenshot.png")
        mime = shot.get("mimeType", "image/png")
        size_bytes = shot.get("sizeBytes", 0)
        source = shot.get("source", "capture")
        data_url = shot.get("dataUrl", "")

        decoded_ok = False
        if isinstance(data_url, str):
            m = DATA_URL_RE.match(data_url.strip())
            if m:
                fmt = m.group(1).lower()
                if fmt == "jpg":
                    fmt = "jpeg"
                try:
                    raw_bytes = base64.b64decode(m.group(2))
                    image_blocks.append(
                        {
                            "image": {
                                "format": fmt,
                                "source": {"bytes": raw_bytes},
                            }
                        }
                    )
                    decoded_ok = True
                except Exception:
                    decoded_ok = False

        metadata.append(
            {
                "filename": filename,
                "mimeType": mime,
                "source": source,
                "sizeBytes": size_bytes,
                "attachedAsVisionBlock": decoded_ok,
            }
        )

    return image_blocks, metadata


def normalize_bug_bundle(bundle: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Deterministic (No-LLM) normalization & enrichment of the React context_collector JSON."""
    network_calls = bundle.get("networkCalls", {}).get("calls", []) or []
    console_logs = bundle.get("consoleLogs", {}) or {}
    bug_report = bundle.get("bugReport", {}) or {}
    browser_info = bundle.get("browserInfo", {}) or {}
    crash_data = bundle.get("crashData", {}) or {}
    screenshots = bundle.get("screenshots", []) or []

    # 1. Extract real UUIDs (e.g. orderId) from network URLs even if QA entered "1"
    extracted_uuids: list[str] = []
    seen_uuids: set[str] = set()
    timestamps: list[datetime] = []
    failed_calls: list[dict[str, Any]] = []
    cached_get_after_mutation: list[dict[str, Any]] = []

    last_mutation_ts: datetime | None = None
    for call in network_calls:
        url = str(call.get("url", ""))
        for uid in UUID_RE.findall(url):
            if uid not in seen_uuids:
                seen_uuids.add(uid)
                extracted_uuids.append(uid)

        ts = _parse_iso(call.get("timestamp"))
        if ts:
            timestamps.append(ts)

        method = str(call.get("method", "GET")).upper()
        if not call.get("ok", True) or (isinstance(call.get("status"), int) and call["status"] >= 400):
            failed_calls.append(call)

        if method in {"POST", "PUT", "PATCH", "DELETE"} and call.get("ok", False):
            last_mutation_ts = ts
        elif (
            method == "GET"
            and last_mutation_ts is not None
            and ts is not None
            and abs((ts - last_mutation_ts).total_seconds()) <= 5
            and call.get("cacheControl")
        ):
            cached_get_after_mutation.append(
                {
                    "url": url,
                    "durationMs": call.get("durationMs"),
                    "cacheControl": call.get("cacheControl"),
                    "timestamp": call.get("timestamp"),
                }
            )

    collected_dt = _parse_iso(bundle.get("collectedAt"))
    if collected_dt:
        timestamps.append(collected_dt)

    if timestamps:
        window_start = (min(timestamps) - timedelta(minutes=2)).astimezone(timezone.utc).isoformat()
        window_end = (max(timestamps) + timedelta(minutes=2)).astimezone(timezone.utc).isoformat()
    else:
        now = datetime.now(timezone.utc)
        window_start = (now - timedelta(minutes=15)).isoformat()
        window_end = now.isoformat()

    image_blocks, screenshot_meta = decode_screenshot_blocks(screenshots)

    normalized = {
        "bugId": bundle.get("id", "unknown"),
        "collectedAt": bundle.get("collectedAt"),
        "collector": bundle.get("collector", "context_collector"),
        "llmUsedInCollector": False,
        "bugReport": bug_report,
        "browserInfo": browser_info,
        "extractedOrderUuids": extracted_uuids,
        "telemetryTimeWindowUtc": {
            "start": window_start,
            "end": window_end,
        },
        "deterministicSignals": {
            "failedNetworkCallsCount": len(failed_calls),
            "failedNetworkCalls": failed_calls,
            "cachedGetRightAfterMutation": cached_get_after_mutation,
            "jsErrorsCount": len(crash_data.get("jsErrors", []) or []),
            "consoleTopErrors": console_logs.get("topErrors", []),
        },
        "networkCalls": network_calls,
        "consoleEntries": console_logs.get("entries", []),
        "jsErrors": crash_data.get("jsErrors", []),
        "screenshots": screenshot_meta,
    }
    return normalized, image_blocks


class ContextNormalizerNode(MultiAgentBase):
    """Deterministic No-LLM Strands Graph entry node.

    Strips heavy base64 screenshots into native multimodal blocks, extracts real order UUIDs,
    and computes exact UTC windows for Grafana Tempo/Loki queries before any LLM reads a token.
    """

    def __init__(self, name: str = "context_normalizer") -> None:
        super().__init__()
        self.id = name
        self.name = name

    async def invoke_async(
        self,
        task: str | list[ContentBlock],
        invocation_state: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> MultiAgentResult:
        state = invocation_state if invocation_state is not None else {}
        bundle = state.get("raw_bundle")
        if bundle is None and isinstance(task, str):
            bundle = json.loads(task)

        normalized, image_blocks = normalize_bug_bundle(bundle or {})
        state["normalized_context"] = normalized
        state["screenshot_blocks"] = image_blocks

        briefing_text = (
            "NORMALIZED QA BUG CONTEXT (deterministic no-LLM collector output; "
            "base64 screenshots stripped and attached as vision blocks):\n"
            + json.dumps(normalized, indent=2)
        )

        content_blocks: list[ContentBlock] = [{"text": briefing_text}]
        content_blocks.extend(image_blocks)

        agent_result = AgentResult(
            stop_reason="end_turn",
            message=Message(role="user", content=content_blocks),
            metrics=EventLoopMetrics(),
            state={"normalized": True},
        )
        node_result = NodeResult(
            result=agent_result,
            status=Status.COMPLETED,
            execution_count=1,
        )
        return MultiAgentResult(
            status=Status.COMPLETED,
            results={self.name: node_result},
            execution_count=1,
        )
