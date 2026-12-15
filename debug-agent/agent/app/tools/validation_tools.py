from __future__ import annotations

import difflib
import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from strands import tool

from app.config import get_settings


def _copy_subdir_for_sandbox(src: Path, dst: Path, ignore_names: set[str], symlink_names: set[str]) -> None:
    dst.mkdir(parents=True, exist_ok=True)
    for entry in src.iterdir():
        if entry.name in ignore_names:
            continue
        target = dst / entry.name
        if entry.name in symlink_names and entry.exists():
            os.symlink(entry, target)
        elif entry.is_dir():
            _copy_subdir_for_sandbox(entry, target, ignore_names, symlink_names)
        else:
            shutil.copy2(entry, target)


def _run_cmd(cmd: list[str], cwd: Path, timeout: int = 120) -> dict[str, Any]:
    try:
        proc = subprocess.run(
            cmd,
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        combined = ((proc.stdout or "") + "\n" + (proc.stderr or "")).strip()
        tail = "\n".join(combined.splitlines()[-40:])
        return {
            "command": " ".join(cmd),
            "passed": proc.returncode == 0,
            "exit_code": proc.returncode,
            "output_tail": tail,
        }
    except subprocess.TimeoutExpired:
        return {
            "command": " ".join(cmd),
            "passed": False,
            "exit_code": -1,
            "output_tail": f"Command timed out after {timeout}s",
        }
    except Exception as exc:
        return {
            "command": " ".join(cmd),
            "passed": False,
            "exit_code": -1,
            "output_tail": str(exc),
        }


@tool
def validate_patch_in_sandbox(
    edits_json: str,
    run_backend_tests: bool = False,
    run_frontend_build: bool = False,
    maven_test: str = "EsspressoApplicationTests",
) -> str:
    """Apply candidate code edits in an isolated temp copy of the repo (never mutating the real workspace),
    generate a verified unified diff, and run Maven backend tests and/or React frontend build.

    Args:
        edits_json: JSON array of objects: [{"file_path": "backend/src/...", "target": "exact old text", "replacement": "new text"}].
        run_backend_tests: Set True when backend Java/resource files were modified.
        run_frontend_build: Set True when frontend or debug-agent TS/TSX files were modified.
        maven_test: Optional Maven -Dtest selector (default 'EsspressoApplicationTests').
    """
    root = get_settings().repo_root.resolve()
    try:
        edits = json.loads(edits_json)
        if not isinstance(edits, list) or len(edits) == 0:
            return json.dumps({"passed": False, "error": "edits_json must be a non-empty JSON array"})
    except json.JSONDecodeError as exc:
        return json.dumps({"passed": False, "error": f"Invalid edits_json: {exc}"})

    # Auto-detect scopes if neither flag was explicitly set
    touches_backend = any(str(e.get("file_path", "")).startswith("backend/") for e in edits)
    touches_frontend = any(
        str(e.get("file_path", "")).startswith(("frontend/", "debug-agent/src/")) for e in edits
    )
    do_backend = run_backend_tests or touches_backend
    do_frontend = run_frontend_build or touches_frontend

    tmp_dir = Path(tempfile.mkdtemp(prefix="esspresso-verify-"))
    try:
        # Copy only what's needed into the isolated sandbox
        if do_backend and (root / "backend").exists():
            _copy_subdir_for_sandbox(
                root / "backend",
                tmp_dir / "backend",
                ignore_names={"target", ".idea"},
                symlink_names=set(),
            )
        if do_frontend and (root / "frontend").exists():
            _copy_subdir_for_sandbox(
                root / "frontend",
                tmp_dir / "frontend",
                ignore_names={"dist"},
                symlink_names={"node_modules"},
            )
            if (root / "debug-agent" / "src").exists():
                _copy_subdir_for_sandbox(
                    root / "debug-agent" / "src",
                    tmp_dir / "debug-agent" / "src",
                    ignore_names=set(),
                    symlink_names=set(),
                )

        # Apply edits and build a real unified diff
        diffs: list[str] = []
        apply_errors: list[str] = []
        for edit in edits:
            rel_path = str(edit.get("file_path", "")).lstrip("/")
            target_text = str(edit.get("target", ""))
            replacement_text = str(edit.get("replacement", ""))

            sandbox_file = (tmp_dir / rel_path).resolve()
            if tmp_dir.resolve() not in sandbox_file.parents or not sandbox_file.is_file():
                apply_errors.append(f"File not found in sandbox: {rel_path}")
                continue

            original = sandbox_file.read_text(encoding="utf-8")
            if not target_text or target_text not in original:
                apply_errors.append(f"Target snippet not found in {rel_path}")
                continue

            updated = original.replace(target_text, replacement_text, 1)
            sandbox_file.write_text(updated, encoding="utf-8")

            file_diff = "".join(
                difflib.unified_diff(
                    original.splitlines(keepends=True),
                    updated.splitlines(keepends=True),
                    fromfile=f"a/{rel_path}",
                    tofile=f"b/{rel_path}",
                )
            )
            if file_diff:
                diffs.append(file_diff)

        if apply_errors:
            return json.dumps(
                {
                    "passed": False,
                    "apply_errors": apply_errors,
                    "checks": [],
                    "verified_diff": "\n".join(diffs),
                },
                indent=2,
            )

        checks: list[dict[str, Any]] = []
        if do_backend:
            mvn_cmd = ["mvn", "-f", str(tmp_dir / "backend" / "pom.xml")]
            if maven_test.strip():
                mvn_cmd.append(f"-Dtest={maven_test.strip()}")
            mvn_cmd.append("test")
            checks.append(_run_cmd(mvn_cmd, cwd=tmp_dir, timeout=120))

        if do_frontend:
            npm_cmd = ["npm", "--prefix", str(tmp_dir / "frontend"), "run", "build"]
            checks.append(_run_cmd(npm_cmd, cwd=tmp_dir, timeout=90))

        all_passed = bool(checks) and all(c["passed"] for c in checks)
        return json.dumps(
            {
                "passed": all_passed,
                "checks": checks,
                "verified_diff": "\n".join(diffs),
            },
            indent=2,
        )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)
