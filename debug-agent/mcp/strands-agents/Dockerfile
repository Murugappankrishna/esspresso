FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim

ENV UV_TOOL_BIN_DIR=/usr/local/bin \
    UV_TOOL_DIR=/opt/uv-tools \
    PYTHONUNBUFFERED=1

RUN uv tool install strands-agents-mcp-server

ENTRYPOINT ["strands-agents-mcp-server"]
