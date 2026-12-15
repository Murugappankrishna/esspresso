from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class CollectedBugContext(BaseModel):
    """Input payload emitted by the no-LLM React context_collector."""

    model_config = ConfigDict(extra="allow")

    id: str
    collectedAt: str
    collector: str = "context_collector"
    llmUsed: bool = False
    bugReport: dict[str, Any] = Field(default_factory=dict)
    browserInfo: dict[str, Any] = Field(default_factory=dict)
    crashData: dict[str, Any] = Field(default_factory=dict)
    consoleLogs: dict[str, Any] = Field(default_factory=dict)
    networkCalls: dict[str, Any] = Field(default_factory=dict)
    screenshots: list[dict[str, Any]] = Field(default_factory=list)


BugCategory = Literal[
    "esspresso_code",
    "third_party_library",
    "infrastructure",
    "network",
]


class BugClassification(BaseModel):
    """Structured output of the Classification node (first LLM call)."""

    category: BugCategory = Field(
        description="Primary fault domain: esspresso_code, third_party_library, infrastructure, or network."
    )
    needs_pr: bool = Field(
        description="True if fixing this bug requires a code or configuration PR in this repository."
    )
    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description="Confidence score between 0.0 and 1.0 for this initial classification.",
    )
    summary: str = Field(
        description="One-to-two sentence initial triage summary explaining the working hypothesis."
    )
    target_order_ids: list[str] = Field(
        default_factory=list,
        description="Extracted order UUIDs or identifiers to query in Grafana Tempo/Loki.",
    )
    investigation_questions: list[str] = Field(
        default_factory=list,
        description="Concrete questions for the parallel telemetry, breadcrumb, and code subagents.",
    )


class CodeCulprit(BaseModel):
    file_path: str = Field(description="Workspace-relative file path, e.g. backend/src/... or frontend/src/...")
    symbol_or_lines: str = Field(description="Relevant method, component, or line range")
    reason: str = Field(description="Why this code is implicated in the bug")
    recent_commit: str | None = Field(default=None, description="Relevant git commit hash/message if found")


class RcaSynthesis(BaseModel):
    """Structured RCA synthesis produced by the fan-in synthesizer node."""

    category: BugCategory
    needs_pr: bool
    confidence: float = Field(ge=0.0, le=1.0)
    root_cause_summary: str = Field(description="Clear, concise root-cause explanation backed by evidence.")
    user_timeline: list[str] = Field(
        default_factory=list,
        description="Chronological reconstruction of user actions, UI state, and API calls.",
    )
    telemetry_evidence: list[str] = Field(
        default_factory=list,
        description="Key findings from Grafana Tempo traces, Loki logs, and Prometheus metrics (or note if unavailable).",
    )
    code_culprits: list[CodeCulprit] = Field(
        default_factory=list,
        description="Implicated source files and commits.",
    )
    recommended_fix: list[str] = Field(
        default_factory=list,
        description="Concrete, actionable steps to fix the root cause.",
    )


class FeatureFlagMitigation(BaseModel):
    """Immediate mitigation via feature-flag rollback if a matching flag exists."""

    matched: bool = Field(description="True if a feature flag in application.yaml matches this bug.")
    flag_name: str | None = Field(default=None, description="Matching feature flag key, e.g. esspresso.bugs.stale-cache-headers")
    config_file: str | None = Field(default=None, description="Config file containing the flag")
    rollback_snippet: str | None = Field(default=None, description="Minimal YAML/config rollback snippet")
    reason: str = Field(description="Why this flag matches (or why no flag matched).")


class FilePatch(BaseModel):
    """Drafted unified diff for a single source file."""

    file_path: str = Field(description="Workspace-relative path of the file to patch")
    explanation: str = Field(description="Concise explanation of the change")
    target_snippet: str = Field(
        default="",
        description="Exact verbatim lines from the existing file to replace (used by validation sandbox).",
    )
    replacement_snippet: str = Field(
        default="",
        description="Exact replacement lines to substitute for target_snippet.",
    )
    unified_diff: str = Field(description="Unified diff snippet showing exact lines removed (-) and added (+)")


class RepairProposal(BaseModel):
    """Structured output of the conditional Repair Node (bigger model + debugger plugin skills)."""

    skills_used: list[str] = Field(
        default_factory=list,
        description="Debugger plugin skills loaded during repair (e.g. spring-debugger, react-debugger).",
    )
    feature_flag_mitigation: FeatureFlagMitigation | None = Field(
        default=None,
        description="Mitigate-first assessment checking whether an active feature flag can be rolled back immediately.",
    )
    pr_title: str = Field(description="Short, descriptive PR title for the permanent code fix.")
    pr_summary: str = Field(description="Concise PR summary explaining root cause and fix.")
    patches: list[FilePatch] = Field(
        default_factory=list,
        description="Drafted unified diffs for each affected source file.",
    )
    verification_commands: list[str] = Field(
        default_factory=list,
        description="Exact commands to verify the fix (e.g. mvn test, npm run build).",
    )


class ValidationCheckResult(BaseModel):
    command: str = Field(description="Build or test command executed in the isolated sandbox.")
    passed: bool = Field(description="True if the command exited with code 0.")
    exit_code: int = Field(default=0)
    output_summary: str = Field(description="Concise summary of test/build result or error lines.")


class ValidationReport(BaseModel):
    """Structured output of Stage 4 (Validation & Diff Creation — Esspresso's Bazel Testing node)."""

    passed: bool = Field(description="True if all sandbox build/test checks passed on the patched code.")
    checks: list[ValidationCheckResult] = Field(
        default_factory=list,
        description="Individual build/test command results.",
    )
    failure_diagnosis: str | None = Field(
        default=None,
        description="If passed=False, exact compiler/test failure feedback for repair_node to retry.",
    )
    verified_diff: str | None = Field(
        default=None,
        description="Clean unified git diff verified in the isolated sandbox.",
    )
    patch_saved_path: str | None = Field(
        default=None,
        description="Local path where the verified .patch file was saved.",
    )
    summary: str = Field(description="One-to-two sentence validation summary.")


class CreatePrRequest(BaseModel):
    """Payload to open a GitHub Draft PR from a verified sandbox patch."""

    bug_id: str
    pr_title: str
    pr_summary: str = ""
    verified_diff: str
    root_cause_summary: str = ""
    feature_flag_mitigation: str | None = None
    user_timeline: list[str] = Field(default_factory=list)
    telemetry_evidence: list[str] = Field(default_factory=list)
    validation_checks: list[str] = Field(default_factory=list)


class CreatePrResponse(BaseModel):
    """Result of raising a GitHub Draft PR."""

    pr_url: str
    pr_number: int
    branch: str
    draft: bool = True
    commit_sha: str


class InvestigationResponse(BaseModel):
    """API response returned to QaBugReportPanel."""

    bug_id: str
    status: str
    model_id: str
    repair_model_id: str | None = None
    validation_model_id: str | None = None
    max_turns_guardrail: int
    grafana_mcp_connected: bool
    classification: BugClassification | None = None
    rca: RcaSynthesis | None = None
    repair: RepairProposal | None = None
    validation: ValidationReport | None = None
    pr: CreatePrResponse | None = None
    node_execution_order: list[str] = Field(default_factory=list)
    total_duration_ms: int = 0
    raw_node_outputs: dict[str, str] = Field(default_factory=dict)
