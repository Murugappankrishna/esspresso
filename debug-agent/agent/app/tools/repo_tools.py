from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

from strands import tool

from app.config import get_settings

IGNORED_DIRS = {
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".venv",
    "__pycache__",
    ".pytest_cache",
    ".idea",
}


def _safe_resolve(rel_path: str) -> Path:
    root = get_settings().repo_root.resolve()
    target = (root / rel_path.lstrip("/")).resolve()
    if root != target and root not in target.parents:
        raise ValueError(f"Path escapes repository root: {rel_path}")
    return target


@tool
def search_codebase(query: str, path_prefix: str = "", max_matches: int = 30) -> str:
    """Search repository source files (case-insensitive substring or regex) for a symbol, endpoint, header, or error message.

    Args:
        query: Text or regex pattern to search for (e.g. 'Cache-Control', '/barista/accept', 'ToastProvider').
        path_prefix: Optional subdirectory relative to repo root (e.g. 'backend/src' or 'frontend/src').
        max_matches: Maximum number of matching lines to return (default 30).
    """
    root = get_settings().repo_root.resolve()
    base = _safe_resolve(path_prefix) if path_prefix else root
    if not base.exists():
        return f"Path not found: {path_prefix}"

    try:
        pattern = re.compile(query, re.IGNORECASE)
    except re.error:
        pattern = re.compile(re.escape(query), re.IGNORECASE)

    matches: list[str] = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = [d for d in dirnames if d not in IGNORED_DIRS]
        for filename in sorted(filenames):
            file_path = Path(dirpath) / filename
            if file_path.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".ico", ".jar", ".lock", ".pdf"}:
                continue
            try:
                text = file_path.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            rel = file_path.relative_to(root).as_posix()
            for lineno, line in enumerate(text.splitlines(), start=1):
                if pattern.search(line):
                    matches.append(f"{rel}:{lineno}: {line.strip()[:200]}")
                    if len(matches) >= max_matches:
                        return "\n".join(matches) + f"\n... (truncated at {max_matches} matches)"

    return "\n".join(matches) if matches else f"No matches found for '{query}' under '{path_prefix or '.'}'."


@tool
def read_repo_file(file_path: str, start_line: int = 1, end_line: int = 200) -> str:
    """Read a slice of a source file in the repository with line numbers.

    Args:
        file_path: Workspace-relative file path (e.g. 'backend/src/main/java/space/murugappan/esspresso/config/WebConfig.java').
        start_line: 1-based starting line number (default 1).
        end_line: 1-based ending line number inclusive (default 200, max 250 lines per call).
    """
    target = _safe_resolve(file_path)
    if not target.is_file():
        return f"File not found: {file_path}"

    start = max(1, start_line)
    end = min(start + 249, max(start, end_line))
    lines = target.read_text(encoding="utf-8", errors="replace").splitlines()
    selected = lines[start - 1 : end]
    numbered = [f"{i}: {line}" for i, line in enumerate(selected, start=start)]
    header = f"--- {file_path} (lines {start}-{min(end, len(lines))} of {len(lines)}) ---"
    return header + "\n" + "\n".join(numbered)


@tool
def list_repo_files(path_prefix: str = "", max_files: int = 100) -> str:
    """List files under a repository subdirectory.

    Args:
        path_prefix: Optional subdirectory relative to repo root (e.g. 'backend/src/main' or 'frontend/src').
        max_files: Maximum files to list (default 100).
    """
    root = get_settings().repo_root.resolve()
    base = _safe_resolve(path_prefix) if path_prefix else root
    if not base.exists():
        return f"Path not found: {path_prefix}"

    found: list[str] = []
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS)
        for filename in sorted(filenames):
            rel = (Path(dirpath) / filename).relative_to(root).as_posix()
            found.append(rel)
            if len(found) >= max_files:
                return "\n".join(found) + f"\n... (truncated at {max_files} files)"
    return "\n".join(found) if found else "(empty)"


@tool
def git_recent_commits(limit: int = 10) -> str:
    """Show recent git commits in the repository for release/regression correlation.

    Args:
        limit: Number of recent commits to return (default 10, max 25).
    """
    root = get_settings().repo_root.resolve()
    safe_limit = max(1, min(limit, 25))
    try:
        proc = subprocess.run(
            ["git", "log", f"-n{safe_limit}", "--oneline", "--stat"],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if proc.returncode != 0:
            return f"git log unavailable: {proc.stderr.strip()}"
        return proc.stdout.strip() or "(no commits)"
    except Exception as exc:
        return f"git log failed: {exc}"


@tool
def git_file_history(file_path: str, limit: int = 5) -> str:
    """Show recent git commit history for a specific file to correlate a bug with a change.

    Args:
        file_path: Workspace-relative file path.
        limit: Number of commits to return (default 5, max 15).
    """
    root = get_settings().repo_root.resolve()
    _safe_resolve(file_path)
    safe_limit = max(1, min(limit, 15))
    try:
        proc = subprocess.run(
            ["git", "log", f"-n{safe_limit}", "--pretty=format:%h %ad %an — %s", "--date=short", "--", file_path],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if proc.returncode != 0:
            return f"git file history unavailable: {proc.stderr.strip()}"
        return proc.stdout.strip() or f"No git history for {file_path}"
    except Exception as exc:
        return f"git file history failed: {exc}"
