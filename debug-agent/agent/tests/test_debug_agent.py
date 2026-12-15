from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from app.hooks import MaxTurnsExceededError, MaxTurnsGuardrail
from app.nodes.normalizer import ContextNormalizerNode, normalize_bug_bundle
from app.server import app
from app.tools.repo_tools import read_repo_file, search_codebase

SAMPLE_PNG_B64 = base64.b64encode(b"\x89PNG\r\n\x1a\nfake-png-bytes").decode("ascii")

SAMPLE_BUNDLE = {
    "id": "bug-1797283125480-88005749",
    "collectedAt": "2026-12-14T21:18:45.480Z",
    "collector": "context_collector",
    "llmUsed": False,
    "bugReport": {
        "title": "Order Accept Fails",
        "severity": "P3",
        "description": "Accept button did not change to accepted; clicking again failed with 400.",
        "orderId": "1",
    },
    "browserInfo": {
        "route": "/barista",
        "pageUrl": "http://localhost:5173/barista",
        "baristaId": "barista-bd4a5c89",
    },
    "crashData": {"jsErrors": []},
    "consoleLogs": {
        "topErrors": [
            {
                "signature": "Cannot update a component (`ToastProvider`) while rendering (`BaristaView`)",
                "occurrences": 1,
            }
        ],
        "entries": [],
    },
    "networkCalls": {
        "calls": [
            {
                "timestamp": "2026-12-14T21:16:13.430Z",
                "method": "POST",
                "url": "http://localhost:8080/barista/accept/d8c8f419-2f65-46b4-b268-9fd7dd39acd5",
                "status": 200,
                "durationMs": 58,
                "ok": True,
            },
            {
                "timestamp": "2026-12-14T21:16:13.488Z",
                "method": "GET",
                "url": "http://localhost:8080/orders/d8c8f419-2f65-46b4-b268-9fd7dd39acd5",
                "status": 200,
                "durationMs": 1,
                "ok": True,
                "cacheControl": "public, max-age=30",
            },
            {
                "timestamp": "2026-12-14T21:16:14.330Z",
                "method": "POST",
                "url": "http://localhost:8080/barista/accept/d8c8f419-2f65-46b4-b268-9fd7dd39acd5",
                "status": 400,
                "durationMs": 37,
                "ok": False,
            },
        ]
    },
    "screenshots": [
        {
            "filename": "capture-1.png",
            "mimeType": "image/png",
            "source": "capture",
            "sizeBytes": 1234,
            "dataUrl": f"data:image/png;base64,{SAMPLE_PNG_B64}",
        }
    ],
}


def test_normalize_bug_bundle_extracts_uuid_cache_signal_and_vision_block() -> None:
    normalized, image_blocks = normalize_bug_bundle(SAMPLE_BUNDLE)

    assert normalized["extractedOrderUuids"] == ["d8c8f419-2f65-46b4-b268-9fd7dd39acd5"]
    assert normalized["deterministicSignals"]["failedNetworkCallsCount"] == 1
    assert len(normalized["deterministicSignals"]["cachedGetRightAfterMutation"]) == 1
    assert normalized["screenshots"][0]["attachedAsVisionBlock"] is True
    assert "dataUrl" not in normalized["screenshots"][0]
    assert len(image_blocks) == 1
    assert image_blocks[0]["image"]["format"] == "png"
    assert image_blocks[0]["image"]["source"]["bytes"].startswith(b"\x89PNG")


@pytest.mark.asyncio
async def test_context_normalizer_node_runs_without_llm() -> None:
    node = ContextNormalizerNode()
    state = {"raw_bundle": SAMPLE_BUNDLE}
    res = await node.invoke_async("Investigate", invocation_state=state)
    assert res.status.value == "completed"
    assert "context_normalizer" in res.results
    assert state["normalized_context"]["extractedOrderUuids"] == [
        "d8c8f419-2f65-46b4-b268-9fd7dd39acd5"
    ]


def test_max_turns_guardrail_graceful_wrap_up_and_hard_cap() -> None:
    from types import SimpleNamespace

    guardrail = MaxTurnsGuardrail(max_turns=10, agent_label="classifier")
    guardrail._on_before_invocation(None)  # type: ignore[arg-type]
    for _ in range(8):
        guardrail._on_before_model_call(None)  # type: ignore[arg-type]
        tool_ev = SimpleNamespace(cancel_tool=False)
        guardrail._on_before_tool_call(tool_ev)  # type: ignore[arg-type]
        assert tool_ev.cancel_tool is False

    # Turn 9 (max_turns - 1): gracefully cancels new tool calls so agent wraps up
    guardrail._on_before_model_call(None)  # type: ignore[arg-type]
    tool_ev = SimpleNamespace(cancel_tool=False)
    guardrail._on_before_tool_call(tool_ev)  # type: ignore[arg-type]
    assert isinstance(tool_ev.cancel_tool, str)
    assert "Tool budget reached" in tool_ev.cancel_tool

    # Turn 10 still allowed for final summary; turn 11 raises hard cap
    guardrail._on_before_model_call(None)  # type: ignore[arg-type]
    with pytest.raises(MaxTurnsExceededError):
        guardrail._on_before_model_call(None)  # type: ignore[arg-type]

    # New invocation resets counter
    guardrail._on_before_invocation(None)  # type: ignore[arg-type]
    guardrail._on_before_model_call(None)  # type: ignore[arg-type]
    assert guardrail.turns_used == 1


def test_repo_tools_find_stale_cache_header_and_block_escape() -> None:
    hits = search_codebase("staleCacheHeaderWebFilter", path_prefix="backend/src")
    assert "WebConfig.java" in hits

    with pytest.raises(ValueError, match="escapes repository root"):
        read_repo_file("../../etc/passwd")


def test_fastapi_health_and_missing_key_guard(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.config.load_dotenv", lambda *a, **kw: False)
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("MAX_AGENT_TURNS", "10")
    client = TestClient(app)

    health = client.get("/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["max_agent_turns"] == 10
    assert body["gemini_key_configured"] is False

    resp = client.post("/api/investigate", json=SAMPLE_BUNDLE)
    assert resp.status_code == 503
    assert "GEMINI_API_KEY" in resp.json()["detail"]


def test_debugger_skills_and_needs_pr_conditional_edge() -> None:
    from types import SimpleNamespace

    from app.graph import needs_pr_condition
    from app.schemas import RcaSynthesis
    from app.skills.debugger_skills import list_debugger_skills, load_debugger_skill

    skills_list = list_debugger_skills()
    assert "spring-debugger" in skills_list
    assert "react-debugger" in skills_list
    assert "stale-cache-headers" in load_debugger_skill("spring-debugger")

    rca_true = RcaSynthesis(
        category="esspresso_code",
        needs_pr=True,
        confidence=0.95,
        root_cause_summary="Stale Cache-Control header.",
    )
    rca_false = RcaSynthesis(
        category="network",
        needs_pr=False,
        confidence=0.8,
        root_cause_summary="Transient network blip.",
    )

    state_true = SimpleNamespace(
        results={"rca_synthesizer": SimpleNamespace(result=SimpleNamespace(structured_output=rca_true))}
    )
    state_false = SimpleNamespace(
        results={"rca_synthesizer": SimpleNamespace(result=SimpleNamespace(structured_output=rca_false))}
    )

    assert needs_pr_condition(state_true) is True  # type: ignore[arg-type]
    assert needs_pr_condition(state_false) is False  # type: ignore[arg-type]


def test_should_retry_repair_cyclic_condition() -> None:
    from types import SimpleNamespace

    from app.graph import should_retry_repair
    from app.schemas import ValidationReport

    retry_fn = should_retry_repair(max_retries=2)

    failed_report = ValidationReport(passed=False, summary="Build failed")
    passed_report = ValidationReport(passed=True, summary="All checks passed")

    # Failed on attempt 1 -> retry!
    state_fail_1 = SimpleNamespace(
        results={
            "validation_node": SimpleNamespace(
                execution_count=1,
                result=SimpleNamespace(structured_output=failed_report),
            )
        }
    )
    assert retry_fn(state_fail_1) is True  # type: ignore[arg-type]

    # Failed on attempt 3 (> max_retries=2) -> stop retrying
    state_fail_3 = SimpleNamespace(
        results={
            "validation_node": SimpleNamespace(
                execution_count=3,
                result=SimpleNamespace(structured_output=failed_report),
            )
        }
    )
    assert retry_fn(state_fail_3) is False  # type: ignore[arg-type]

    # Passed -> stop retrying
    state_pass = SimpleNamespace(
        results={
            "validation_node": SimpleNamespace(
                execution_count=1,
                result=SimpleNamespace(structured_output=passed_report),
            )
        }
    )
    assert retry_fn(state_pass) is False  # type: ignore[arg-type]


def test_pr_endpoint_requires_github_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.config.load_dotenv", lambda *a, **kw: False)
    monkeypatch.setenv("GITHUB_TOKEN", "")
    client = TestClient(app)

    resp = client.post(
        "/api/pr",
        json={
            "bug_id": "bug-123",
            "pr_title": "Fix stale cache",
            "verified_diff": "--- a/x\n+++ b/x\n",
        },
    )
    assert resp.status_code == 503
    assert "GITHUB_TOKEN" in resp.json()["detail"]
