from __future__ import annotations

import logging
import time
from contextlib import nullcontext
from typing import Any

from strands import Agent
from strands.models.gemini import GeminiModel
from strands.multiagent import GraphBuilder
from strands.multiagent.base import Status
from strands.multiagent.graph import GraphState

from app.config import AGENT_DIR, Settings, get_settings
from app.hooks import MaxTurnsGuardrail, RpmPacerHook
from app.nodes.normalizer import ContextNormalizerNode
from app.schemas import (
    BugClassification,
    CollectedBugContext,
    InvestigationResponse,
    RcaSynthesis,
    RepairProposal,
    ValidationReport,
)
from app.skills.debugger_skills import list_debugger_skills, load_debugger_skill
from app.tools.grafana_mcp import create_grafana_mcp_client
from app.tools.repo_tools import (
    git_file_history,
    git_recent_commits,
    list_repo_files,
    read_repo_file,
    search_codebase,
)
from app.tools.validation_tools import validate_patch_in_sandbox

logger = logging.getLogger(__name__)

# Keep only the high-signal read-only Grafana MCP tools (~15K prompt tokens saved per turn!)
ALLOWED_GRAFANA_TOOLS = {
    "list_datasources",
    "get_datasource_by_uid",
    "query_loki_logs",
    "list_loki_label_names",
    "list_loki_label_values",
    "query_prometheus",
    "grafana_api_request",
}


CLASSIFIER_PROMPT = """You are the Classification & Triage Node (first LLM call) for the Esspresso coffee-ordering app (Spring Boot 4.2 backend + React 19 frontend + PostgreSQL + Grafana OTEL-LGTM).

Given the deterministic normalized QA bug context:
1. Categorise the primary fault domain into one of:
   - `esspresso_code`: Bug in Esspresso frontend or backend code/config
   - `third_party_library`: Bug in an external dependency (React, Spring, browser, etc.)
   - `infrastructure`: Database, Docker, container, or deployment issue
   - `network`: Transient connectivity, DNS, proxy, or CORS/network drop
2. Decide `needs_pr` (true if a code/config PR in this repo is required).
3. Attach a calibrated `confidence` score (0.0 to 1.0).
4. List extracted `target_order_ids` (prefer full UUIDs from `extractedOrderUuids` over shorthand QA numbers).
5. Formulate 2–4 crisp `investigation_questions` for the parallel downstream specialists (Telemetry/Grafana, Breadcrumb/Timeline, and Code/Git Correlator).
"""

TELEMETRY_PROMPT = """You are the Telemetry Investigator subagent (parallel RCA branch).
You have read-only Grafana MCP tools connected to local `otel-lgtm` (datasource UIDs are typically `loki`, `tempo`, `prometheus`).

Efficiency rules (IMPORTANT — stay within 2–3 tool turns!):
- Batch independent tool calls in the same turn whenever possible.
- Query Loki logs (`datasourceUid="loki"`, `{service_name="esspresso"} |= "<orderId>"`) and/or Tempo traces via `grafana_api_request` (`/api/datasources/proxy/uid/tempo/api/search?q={resource.service.name="esspresso"}` or `/api/datasources/proxy/uid/tempo/api/traces/<traceId>`).
- Once you have confirmed backend log/trace evidence (or confirmed no matching logs/traces exist), STOP calling tools and return a concise evidence summary (exact trace IDs, log lines, status codes).
"""

BREADCRUMB_PROMPT = """You are the Breadcrumb & Vision Analyst subagent (parallel RCA branch).
Your job is to reconstruct the exact user timeline from:
- `networkCalls` (order of requests, HTTP methods, status codes, durations, `Cache-Control` headers)
- `consoleEntries` and `jsErrors` (React warnings, exceptions, stack traces)
- Any attached UI screenshot(s) (describe visible UI state, buttons, badges, order status, and discrepancies with API responses)

Pay special attention to subtle anomalies like:
- Stale HTTP caching (`Cache-Control: public, max-age=...` causing 1ms cached GET responses right after a POST mutation)
- Race conditions, duplicate clicks, WebSocket/SSE gaps, or React state-update-in-render warnings.

Return a crisp, timestamped chronological user timeline and key UI/browser findings.
"""

CODE_CORRELATOR_PROMPT = """You are the Code & Release Correlator subagent (parallel RCA branch).
You have read-only tools to inspect the Esspresso monorepo (`backend/`, `frontend/`, `debug-agent/`) and its `git` history.

Efficiency rules (IMPORTANT — finish in 3–4 tool turns!):
- Batch multiple `search_codebase` or `read_repo_file` calls in parallel in a SINGLE turn!
- If `deterministicSignals.cachedGetRightAfterMutation` is non-empty, ALWAYS search `backend/src` for `max-age` / `staleCacheHeader` / `WebConfig` on Turn 1!
- Turn 1: Run 2–3 targeted `search_codebase` calls for the failing endpoint, cache/header filter, or React component.
- Turn 2: `read_repo_file` on the top 1–2 matching files + `git_file_history` on the main suspect file in parallel.
- Turn 3: STOP calling tools and return exact file paths, symbol/line numbers, git commit, and root-cause mechanism.
"""

SYNTHESIZER_PROMPT = """You are the Root-Cause Analysis (RCA) Synthesizer node (fan-in aggregator).
You receive the outputs from:
- `context_normalizer` (deterministic QA bundle)
- `classifier` (initial triage category, confidence, needs_pr)
- `telemetry_investigator` (Grafana Loki/Tempo/Prometheus evidence)
- `breadcrumb_analyst` (chronological user timeline + screenshot findings)
- `code_correlator` (exact source files, lines, and git history)

Synthesize all evidence into a single, authoritative, structured `RcaSynthesis`:
- Refine `category`, `needs_pr`, and `confidence` using the confirmed evidence.
- Write a crisp `root_cause_summary`.
- Provide a clean `user_timeline`, `telemetry_evidence`, `code_culprits` (exact paths & line numbers), and concrete `recommended_fix` steps.
"""

REPAIR_PROMPT = """You are the Fix & Mitigation (Repair) Node — triggered only when `needs_pr == True`.
You draft a production-ready mitigation & code fix using domain-specific debugger plugin skills.

Follow this exact order (finish in 3–5 tool turns by batching calls!):
1. **Load Plugin Skill(s) + Check Feature Flags (Turn 1, in parallel):**
   - Call `load_debugger_skill` for the relevant domain (`spring-debugger`, `react-debugger`, and/or `observability-debugger`).
   - Read `backend/src/main/resources/application.yaml` to check if an active `esspresso.bugs.*` feature flag matches this bug.
2. **Mitigate First:**
   - If a feature flag strongly matches the RCA (e.g. `esspresso.bugs.stale-cache-headers: true`), populate `feature_flag_mitigation` with `matched=True`, the exact flag name, config file, and 1-line rollback snippet.
3. **Read Exact Target Lines (Turn 2, in parallel):**
   - Call `read_repo_file` on the 1–2 culprit files from the RCA so your unified diffs match the exact real code and line context.
4. **Draft Permanent Fix (`RepairProposal`):**
   - Produce a crisp `pr_title`, `pr_summary`, and for each modified file provide `target_snippet` (exact verbatim lines from the file), `replacement_snippet` (exact replacement lines), and `unified_diff`, plus `verification_commands`.
   - If you are revisiting this node after a `validation_node` failure, read the exact failure feedback and fix the compilation/test error in your updated `target_snippet` / `replacement_snippet`!
   - Never fabricate file contents — base every diff strictly on lines you read.
"""

VALIDATION_PROMPT = """You are Stage 4: the Validation & Diff Creation Node (Esspresso's equivalent of Uber's Bazel Testing stage).
Your job is to validate the patch proposed by `repair_node` in an isolated sandbox (which never mutates the live repo) and deliver a verified unified diff.

Steps (finish in 1–2 tool turns!):
1. Extract the `patches` from `repair_node` (`file_path`, `target_snippet`, `replacement_snippet`) and pass them as `edits_json` to `validate_patch_in_sandbox`.
   - Set `run_backend_tests=True` if any `backend/` file is touched (use `maven_test="EsspressoApplicationTests"` or a specific test class if appropriate).
   - Set `run_frontend_build=True` if any `frontend/` or `debug-agent/src/` file is touched.
2. Inspect the sandbox result:
   - If `passed=True`: return `ValidationReport(passed=True, checks=..., verified_diff=..., summary=...)`.
   - If `passed=False`: return `ValidationReport(passed=False, checks=..., failure_diagnosis=<exact compiler/test/apply error so repair_node can fix it on retry>, summary=...)`.
"""


def _make_gemini_model(settings: Settings, model_id: str, temperature: float = 0.2) -> GeminiModel:
    if not settings.gemini_api_key:
        raise ValueError(
            "GEMINI_API_KEY is not set. Add it to debug-agent/agent/.env or export GEMINI_API_KEY."
        )
    return GeminiModel(
        client_args={"api_key": settings.gemini_api_key},
        model_id=model_id,
        params={
            "temperature": temperature,
            "max_output_tokens": 4096,
        },
    )


def _filter_grafana_tools(tools: list[Any]) -> list[Any]:
    filtered = []
    for t in tools:
        name = getattr(t, "tool_name", None) or getattr(t, "name", "")
        if name in ALLOWED_GRAFANA_TOOLS:
            filtered.append(t)
    return filtered or tools


def all_dependencies_complete(required_nodes: list[str]):
    """AND-join edge condition: wait until every parallel branch has completed."""

    def _check(state: GraphState) -> bool:
        return all(
            node_id in state.results and state.results[node_id].status == Status.COMPLETED
            for node_id in required_nodes
        )

    return _check


def needs_pr_condition(state: GraphState) -> bool:
    """Conditional edge from rca_synthesizer -> repair_node: only run Repair when needs_pr is True."""
    rca_node = state.results.get("rca_synthesizer")
    if rca_node is None:
        return False
    inner = getattr(rca_node, "result", None)
    structured = getattr(inner, "structured_output", None)
    if isinstance(structured, RcaSynthesis):
        return bool(structured.needs_pr)
    return '"needs_pr": true' in str(inner).lower()


def should_retry_repair(max_retries: int):
    """Cyclic feedback edge: validation_node -> repair_node if validation failed and retries remain."""

    def _check(state: GraphState) -> bool:
        val_node = state.results.get("validation_node")
        if val_node is None:
            return False
        if val_node.execution_count > max_retries:
            return False
        inner = getattr(val_node, "result", None)
        structured = getattr(inner, "structured_output", None)
        if isinstance(structured, ValidationReport):
            return not structured.passed
        return False

    return _check


def build_debug_graph(
    settings: Settings,
    grafana_tools: list[Any] | None = None,
) -> Any:
    """Assemble the Uber-style Classification, Parallel RCA & Conditional Repair Strands Graph."""
    normalizer = ContextNormalizerNode(name="context_normalizer")

    primary_model_id = settings.gemini_model_id
    code_model_id = settings.code_correlator_model_id
    synth_model_id = settings.synthesizer_model_id
    repair_model_id = settings.repair_model_id
    validation_model_id = settings.validation_model_id

    classifier = Agent(
        name="classifier",
        model=_make_gemini_model(settings, primary_model_id, temperature=0.1),
        system_prompt=CLASSIFIER_PROMPT,
        structured_output_model=BugClassification,
        hooks=[
            MaxTurnsGuardrail(settings.max_agent_turns, "classifier"),
            RpmPacerHook(primary_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    telemetry_prompt = TELEMETRY_PROMPT
    if not grafana_tools:
        telemetry_prompt += (
            "\n\nNOTE: Grafana MCP is currently unavailable for this run. "
            "State clearly that live Grafana MCP telemetry could not be queried and summarize "
            "what Loki/Tempo queries should be run once connected."
        )

    telemetry_investigator = Agent(
        name="telemetry_investigator",
        model=_make_gemini_model(settings, primary_model_id, temperature=0.2),
        system_prompt=telemetry_prompt,
        tools=grafana_tools or [],
        hooks=[
            MaxTurnsGuardrail(settings.max_agent_turns, "telemetry_investigator"),
            RpmPacerHook(primary_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    breadcrumb_analyst = Agent(
        name="breadcrumb_analyst",
        model=_make_gemini_model(settings, primary_model_id, temperature=0.2),
        system_prompt=BREADCRUMB_PROMPT,
        hooks=[
            MaxTurnsGuardrail(settings.max_agent_turns, "breadcrumb_analyst"),
            RpmPacerHook(primary_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    code_correlator = Agent(
        name="code_correlator",
        model=_make_gemini_model(settings, code_model_id, temperature=0.1),
        system_prompt=CODE_CORRELATOR_PROMPT,
        tools=[
            search_codebase,
            read_repo_file,
            list_repo_files,
            git_recent_commits,
            git_file_history,
        ],
        hooks=[
            MaxTurnsGuardrail(settings.max_agent_turns, "code_correlator"),
            RpmPacerHook(code_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    rca_synthesizer = Agent(
        name="rca_synthesizer",
        model=_make_gemini_model(settings, synth_model_id, temperature=0.1),
        system_prompt=SYNTHESIZER_PROMPT,
        structured_output_model=RcaSynthesis,
        hooks=[
            MaxTurnsGuardrail(settings.max_agent_turns, "rca_synthesizer"),
            RpmPacerHook(synth_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    repair_node = Agent(
        name="repair_node",
        model=_make_gemini_model(settings, repair_model_id, temperature=0.1),
        system_prompt=REPAIR_PROMPT,
        tools=[
            list_debugger_skills,
            load_debugger_skill,
            read_repo_file,
            search_codebase,
        ],
        structured_output_model=RepairProposal,
        hooks=[
            MaxTurnsGuardrail(settings.repair_max_turns, "repair_node"),
            RpmPacerHook(repair_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    validation_node = Agent(
        name="validation_node",
        model=_make_gemini_model(settings, validation_model_id, temperature=0.1),
        system_prompt=VALIDATION_PROMPT,
        tools=[validate_patch_in_sandbox],
        structured_output_model=ValidationReport,
        hooks=[
            MaxTurnsGuardrail(settings.validation_max_turns, "validation_node"),
            RpmPacerHook(validation_model_id, settings.model_rpm_limit),
        ],
        callback_handler=None,
    )

    builder = GraphBuilder()
    builder.add_node(normalizer, "context_normalizer")
    builder.add_node(classifier, "classifier")
    builder.add_node(telemetry_investigator, "telemetry_investigator")
    builder.add_node(breadcrumb_analyst, "breadcrumb_analyst")
    builder.add_node(code_correlator, "code_correlator")
    builder.add_node(rca_synthesizer, "rca_synthesizer")
    builder.add_node(repair_node, "repair_node")
    builder.add_node(validation_node, "validation_node")

    # Stage 1 -> Stage 2 (Parallel Fan-Out + AND-Join) -> Stage 3 (Conditional Repair) <-> Stage 4 (Validation)
    parallel_branches = ["telemetry_investigator", "breadcrumb_analyst", "code_correlator"]
    wait_for_all = all_dependencies_complete(parallel_branches)

    builder.add_edge("context_normalizer", "classifier")
    builder.add_edge("classifier", "telemetry_investigator")
    builder.add_edge("classifier", "breadcrumb_analyst")
    builder.add_edge("classifier", "code_correlator")
    builder.add_edge("telemetry_investigator", "rca_synthesizer", condition=wait_for_all)
    builder.add_edge("breadcrumb_analyst", "rca_synthesizer", condition=wait_for_all)
    builder.add_edge("code_correlator", "rca_synthesizer", condition=wait_for_all)
    builder.add_edge("rca_synthesizer", "repair_node", condition=needs_pr_condition)
    builder.add_edge("repair_node", "validation_node")
    builder.add_edge(
        "validation_node",
        "repair_node",
        condition=should_retry_repair(settings.max_repair_retries),
    )

    builder.set_entry_point("context_normalizer")
    builder.reset_on_revisit(True)
    builder.set_max_node_executions(12)
    builder.set_execution_timeout(settings.graph_timeout_seconds)

    return builder.build()


def _extract_node_text(node_result: Any) -> str:
    if node_result is None:
        return ""
    res = getattr(node_result, "result", None)
    if res is None:
        return ""
    return str(res)


async def run_investigation(
    bundle: CollectedBugContext,
    settings: Settings | None = None,
) -> InvestigationResponse:
    """Execute the Strands Classification, RCA & Conditional Repair Graph."""
    cfg = settings or get_settings()
    started = time.perf_counter()

    grafana_mcp_connected = False
    grafana_tools: list[Any] = []
    mcp_ctx: Any = nullcontext()

    if cfg.grafana_mcp_enabled:
        try:
            mcp_client = create_grafana_mcp_client(cfg.grafana_mcp_catalog)
            mcp_client.__enter__()
            all_tools = list(mcp_client.list_tools_sync())
            grafana_tools = _filter_grafana_tools(all_tools)
            grafana_mcp_connected = True
            mcp_ctx = mcp_client
            logger.info(
                "Connected to Grafana MCP (%d/%d tools enabled)",
                len(grafana_tools),
                len(all_tools),
            )
        except Exception as exc:
            logger.warning("Grafana MCP unavailable, continuing without live telemetry tools: %s", exc)
            grafana_mcp_connected = False
            grafana_tools = []
            mcp_ctx = nullcontext()

    try:
        graph = build_debug_graph(cfg, grafana_tools=grafana_tools)
        invocation_state: dict[str, Any] = {"raw_bundle": bundle.model_dump()}

        result = await graph.invoke_async(
            f"Investigate QA bug report {bundle.id}",
            invocation_state=invocation_state,
        )

        classification: BugClassification | None = None
        rca: RcaSynthesis | None = None
        repair: RepairProposal | None = None
        validation: ValidationReport | None = None
        raw_outputs: dict[str, str] = {}

        for node_id, node_res in result.results.items():
            raw_outputs[node_id] = _extract_node_text(node_res)
            inner = getattr(node_res, "result", None)
            structured = getattr(inner, "structured_output", None)
            if node_id == "classifier" and isinstance(structured, BugClassification):
                classification = structured
            elif node_id == "rca_synthesizer" and isinstance(structured, RcaSynthesis):
                rca = structured
            elif node_id == "repair_node" and isinstance(structured, RepairProposal):
                repair = structured
            elif node_id == "validation_node" and isinstance(structured, ValidationReport):
                validation = structured

        # Save verified .patch artifact to debug-agent/agent/artifacts/<bug_id>.patch
        if validation and validation.verified_diff:
            artifacts_dir = AGENT_DIR / "artifacts"
            artifacts_dir.mkdir(parents=True, exist_ok=True)
            patch_path = artifacts_dir / f"{bundle.id}.patch"
            diff_text = validation.verified_diff.rstrip("\n") + "\n"
            patch_path.write_text(diff_text, encoding="utf-8")
            validation.patch_saved_path = str(patch_path)

        elapsed_ms = int((time.perf_counter() - started) * 1000)
        return InvestigationResponse(
            bug_id=bundle.id,
            status=str(result.status.value if hasattr(result.status, "value") else result.status),
            model_id=cfg.gemini_model_id,
            repair_model_id=cfg.repair_model_id if repair else None,
            validation_model_id=cfg.validation_model_id if validation else None,
            max_turns_guardrail=cfg.max_agent_turns,
            grafana_mcp_connected=grafana_mcp_connected,
            classification=classification,
            rca=rca,
            repair=repair,
            validation=validation,
            node_execution_order=[n.node_id for n in result.execution_order],
            total_duration_ms=elapsed_ms,
            raw_node_outputs=raw_outputs,
        )
    finally:
        if grafana_mcp_connected and hasattr(mcp_ctx, "__exit__"):
            try:
                mcp_ctx.__exit__(None, None, None)
            except Exception:
                pass
