from __future__ import annotations

import logging

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.graph import run_investigation
from app.pr_delivery import create_draft_pr
from app.schemas import (
    CollectedBugContext,
    CreatePrRequest,
    CreatePrResponse,
    InvestigationResponse,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger("esspresso.debug_agent")

app = FastAPI(
    title="Esspresso Strands Debug Agent",
    version="0.1.0",
    description="Classification & Parallel RCA Strands Graph powered by Gemini + Grafana MCP.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, object]:
    settings = get_settings()
    return {
        "status": "ok",
        "model_id": settings.gemini_model_id,
        "gemini_key_configured": bool(settings.gemini_api_key),
        "max_agent_turns": settings.max_agent_turns,
        "grafana_mcp_enabled": settings.grafana_mcp_enabled,
        "grafana_mcp_catalog": settings.grafana_mcp_catalog,
        "github_pr_configured": bool(settings.github_token),
        "github_repo": settings.github_repo,
    }


@app.post("/api/pr", response_model=CreatePrResponse)
async def raise_draft_pr(req: CreatePrRequest) -> CreatePrResponse:
    settings = get_settings()
    if not settings.github_token:
        raise HTTPException(
            status_code=503,
            detail=(
                "GITHUB_TOKEN is not configured. Add GITHUB_TOKEN=<your-pat> to "
                "debug-agent/agent/.env (needs repo / pull_requests:write scope) and retry."
            ),
        )
    try:
        return await create_draft_pr(req, settings=settings)
    except Exception as exc:
        logger.exception("Failed to create Draft PR for bug_id=%s", req.bug_id)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/investigate", response_model=InvestigationResponse)
async def investigate(bundle: CollectedBugContext) -> InvestigationResponse:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise HTTPException(
            status_code=503,
            detail=(
                "GEMINI_API_KEY is not configured. Add GEMINI_API_KEY=... to "
                "debug-agent/agent/.env and restart the debug-agent server."
            ),
        )
    try:
        logger.info("Starting Strands Classification & RCA Graph for bug_id=%s", bundle.id)
        return await run_investigation(bundle, settings=settings)
    except Exception as exc:
        logger.exception("Investigation failed for bug_id=%s", bundle.id)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def main() -> None:
    settings = get_settings()
    uvicorn.run(
        "app.server:app",
        host="127.0.0.1",
        port=settings.debug_agent_port,
        reload=False,
    )


if __name__ == "__main__":
    main()
