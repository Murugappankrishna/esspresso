from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv

AGENT_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = AGENT_DIR.parent.parent


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str
    gemini_model_id: str
    code_correlator_model_id: str
    synthesizer_model_id: str
    repair_model_id: str
    validation_model_id: str
    max_agent_turns: int
    repair_max_turns: int
    validation_max_turns: int
    max_repair_retries: int
    model_rpm_limit: int
    graph_timeout_seconds: float
    grafana_mcp_catalog: str
    grafana_mcp_enabled: bool
    github_token: str
    github_repo: str
    github_base_branch: str
    auto_create_pr: bool
    debug_agent_port: int
    repo_root: Path


def get_settings() -> Settings:
    load_dotenv(AGENT_DIR / ".env", override=True)
    default_model = os.getenv("GEMINI_MODEL_ID", "gemini-2.5-flash").strip()
    synth_model = os.getenv("SYNTHESIZER_MODEL_ID", default_model).strip() or default_model
    return Settings(
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        gemini_model_id=default_model,
        code_correlator_model_id=os.getenv("CODE_CORRELATOR_MODEL_ID", default_model).strip() or default_model,
        synthesizer_model_id=synth_model,
        repair_model_id=os.getenv("REPAIR_MODEL_ID", synth_model).strip() or synth_model,
        validation_model_id=os.getenv("VALIDATION_MODEL_ID", default_model).strip() or default_model,
        max_agent_turns=int(os.getenv("MAX_AGENT_TURNS", "10")),
        repair_max_turns=int(os.getenv("REPAIR_MAX_TURNS", "12")),
        validation_max_turns=int(os.getenv("VALIDATION_MAX_TURNS", "8")),
        max_repair_retries=int(os.getenv("MAX_REPAIR_RETRIES", "2")),
        model_rpm_limit=int(os.getenv("MODEL_RPM_LIMIT", "12")),
        graph_timeout_seconds=float(os.getenv("GRAPH_TIMEOUT_SECONDS", "240")),
        grafana_mcp_catalog=os.getenv("GRAFANA_MCP_CATALOG", "mmms-custom-catalog.yaml").strip(),
        grafana_mcp_enabled=os.getenv("GRAFANA_MCP_ENABLED", "true").lower() in ("1", "true", "yes"),
        github_token=os.getenv("GITHUB_TOKEN", "").strip(),
        github_repo=os.getenv("GITHUB_REPO", "Murugappankrishna/esspresso").strip(),
        github_base_branch=os.getenv("GITHUB_BASE_BRANCH", "main").strip() or "main",
        auto_create_pr=os.getenv("AUTO_CREATE_PR", "false").lower() in ("1", "true", "yes"),
        debug_agent_port=int(os.getenv("DEBUG_AGENT_PORT", "8090")),
        repo_root=REPO_ROOT,
    )
