from __future__ import annotations

from mcp import StdioServerParameters, stdio_client
from strands.tools.mcp import MCPClient


def create_grafana_mcp_client(catalog: str = "mmms-custom-catalog.yaml") -> MCPClient:
    """Create a Strands MCPClient wired to the local Docker MCP Toolkit Grafana server."""
    params = StdioServerParameters(
        command="docker",
        args=[
            "mcp",
            "gateway",
            "run",
            "--catalog",
            catalog,
            "--servers",
            "grafana",
        ],
    )
    return MCPClient(lambda: stdio_client(params))
