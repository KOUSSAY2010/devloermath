"""Strict AST-based static validator for Gemini-generated Manim CE scenes.

Checks:
1. Valid Python syntax (ast.parse).
2. Only allowlisted safe imports (manim, math, numpy, random, etc.).
3. No dangerous builtins/calls (eval, exec, __import__, open, subprocess, etc.).
4. Defines at least one Manim Scene subclass with a construct(self) method.
5. Anti-filler guards: caps single self.wait(...) duration, rejects filler wait loops,
   and checks minimum estimated duration.
"""

from __future__ import annotations

import ast
import json
import sys
from pathlib import Path

ALLOWED_IMPORTS = {
    "manim",
    "math",
    "cmath",
    "numpy",
    "random",
    "itertools",
    "functools",
    "typing",
    "colorsys",
    "dataclasses",
}

FORBIDDEN_NAMES = {
    "os",
    "sys",
    "subprocess",
    "shutil",
    "socket",
    "urllib",
    "requests",
    "http",
    "pathlib",
    "ctypes",
    "pickle",
    "marshal",
    "importlib",
    "eval",
    "exec",
    "compile",
    "__import__",
    "open",
    "input",
    "globals",
    "locals",
    "vars",
    "breakpoint",
}

VALID_SCENE_BASES = {
    "Scene",
    "ThreeDScene",
    "MovingCameraScene",
    "ZoomedScene",
    "VectorScene",
    "LinearTransformationScene",
}


def _root_module(name: str) -> str:
    return (name or "").split(".")[0].strip()


def _extract_numeric_run_time(call: ast.Call, default: float = 1.0) -> float:
    for kw in call.keywords:
        if kw.arg == "run_time":
            if isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, (int, float)):
                return max(0.0, float(kw.value.value))
            return default
    if call.func and isinstance(call.func, ast.Attribute) and call.func.attr == "wait":
        if call.args and isinstance(call.args[0], ast.Constant) and isinstance(call.args[0].value, (int, float)):
            return max(0.0, float(call.args[0].value))
    return default


def _get_constant_range_count(iter_node: ast.AST) -> int | None:
    if isinstance(iter_node, ast.Call) and isinstance(iter_node.func, ast.Name) and iter_node.func.id == "range":
        if len(iter_node.args) == 1 and isinstance(iter_node.args[0], ast.Constant) and isinstance(iter_node.args[0].value, int):
            return iter_node.args[0].value
    return None


def validate_scene_source(
    source: str,
    min_duration_sec: float = 0.0,
    max_wait_sec: float = 0.0,
) -> dict:
    errors: list[str] = []
    if not source or not source.strip():
        return {
            "valid": False,
            "errors": ["Scene source code is empty."],
            "scene_classes": [],
            "estimated_duration_sec": 0.0,
            "play_duration_sec": 0.0,
            "wait_duration_sec": 0.0,
            "max_single_wait_sec": 0.0,
        }

    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return {
            "valid": False,
            "errors": [f"SyntaxError at line {exc.lineno}: {exc.msg}"],
            "scene_classes": [],
            "estimated_duration_sec": 0.0,
            "play_duration_sec": 0.0,
            "wait_duration_sec": 0.0,
            "max_single_wait_sec": 0.0,
        }

    scene_classes: list[str] = []
    play_duration = 0.0
    wait_duration = 0.0
    max_single_wait = 0.0

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                root = _root_module(alias.name)
                if root not in ALLOWED_IMPORTS:
                    errors.append(f"Disallowed import '{alias.name}' at line {node.lineno}.")

        elif isinstance(node, ast.ImportFrom):
            root = _root_module(node.module or "")
            if node.level and node.level > 0:
                errors.append(f"Relative import not allowed at line {node.lineno}.")
            elif root not in ALLOWED_IMPORTS:
                errors.append(f"Disallowed import from '{node.module}' at line {node.lineno}.")

        elif isinstance(node, ast.For):
            count = _get_constant_range_count(node.iter)
            if count is not None and count >= 6:
                has_wait = any(
                    isinstance(sub, ast.Call)
                    and isinstance(sub.func, ast.Attribute)
                    and sub.func.attr == "wait"
                    for sub in ast.walk(node)
                )
                if has_wait:
                    errors.append(
                        f"Repetitive wait loop (range({count}) with self.wait) disallowed at line {node.lineno}."
                    )

        elif isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in FORBIDDEN_NAMES:
                errors.append(f"Forbidden call '{node.func.id}()' at line {node.lineno}.")
            elif isinstance(node.func, ast.Attribute) and node.func.attr in {
                "system",
                "popen",
                "Popen",
                "run",
                "eval",
                "exec",
                "__import__",
            }:
                errors.append(f"Forbidden method call '.{node.func.attr}()' at line {node.lineno}.")
            elif isinstance(node.func, ast.Attribute) and node.func.attr == "play":
                play_duration += _extract_numeric_run_time(node, default=1.0)
            elif isinstance(node.func, ast.Name) and node.func.id in {
                "Axes",
                "ThreeDAxes",
                "NumberPlane",
                "Line",
                "DashedLine",
                "Arrow",
                "Vector",
                "ParametricFunction",
                "Surface",
            }:
                for kw in node.keywords:
                    if kw.arg in {"width", "height"}:
                        errors.append(
                            f"Invalid Manim kwarg '{kw.arg}=' on {node.func.id}() at line {node.lineno}; use stroke_width / x_length / y_length."
                        )
            elif isinstance(node.func, ast.Attribute) and node.func.attr == "wait":
                w_dur = _extract_numeric_run_time(node, default=1.0)
                wait_duration += w_dur
                if w_dur > max_single_wait:
                    max_single_wait = w_dur
                if max_wait_sec > 0 and w_dur > max_wait_sec:
                    errors.append(
                        f"Single self.wait({w_dur}s) at line {node.lineno} exceeds anti-filler cap ({max_wait_sec}s)."
                    )

        elif isinstance(node, ast.Name) and node.id in {"__builtins__", "__subclasses__"}:
            errors.append(f"Forbidden identifier '{node.id}' at line {node.lineno}.")

        elif isinstance(node, ast.ClassDef):
            base_names = set()
            for base in node.bases:
                if isinstance(base, ast.Name):
                    base_names.add(base.id)
                elif isinstance(base, ast.Attribute):
                    base_names.add(base.attr)

            if base_names & VALID_SCENE_BASES:
                has_construct = any(
                    isinstance(item, ast.FunctionDef) and item.name == "construct"
                    for item in node.body
                )
                if has_construct:
                    scene_classes.append(node.name)
                else:
                    errors.append(
                        f"Scene class '{node.name}' at line {node.lineno} is missing construct(self)."
                    )

    if not scene_classes:
        errors.append(
            "No valid Manim Scene subclass with a construct(self) method was found."
        )

    estimated_duration = round(play_duration + wait_duration, 2)
    if min_duration_sec > 0 and estimated_duration < min_duration_sec:
        errors.append(
            f"Estimated scene duration ({estimated_duration}s) is below required minimum ({min_duration_sec}s)."
        )

    if estimated_duration >= 30.0 and play_duration > 0 and (wait_duration / estimated_duration) > 0.45:
        errors.append(
            f"Excessive static wait time ({round(wait_duration, 1)}s of {estimated_duration}s > 45% dead-air limit)."
        )

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "scene_classes": scene_classes,
        "estimated_duration_sec": estimated_duration,
        "play_duration_sec": round(play_duration, 2),
        "wait_duration_sec": round(wait_duration, 2),
        "max_single_wait_sec": round(max_single_wait, 2),
    }


def validate_scene_file(
    file_path: str | Path,
    min_duration_sec: float = 0.0,
    max_wait_sec: float = 0.0,
) -> dict:
    path = Path(file_path)
    if not path.exists():
        return {
            "valid": False,
            "errors": [f"Scene file not found: {path}"],
            "scene_classes": [],
            "estimated_duration_sec": 0.0,
            "play_duration_sec": 0.0,
            "wait_duration_sec": 0.0,
            "max_single_wait_sec": 0.0,
        }
    source = path.read_text(encoding="utf-8")
    return validate_scene_source(
        source,
        min_duration_sec=min_duration_sec,
        max_wait_sec=max_wait_sec,
    )


def main() -> int:
    if len(sys.argv) < 2:
        print(
            json.dumps(
                {
                    "valid": False,
                    "errors": ["Usage: validate_manim_scene.py <scene.py> [--min-duration N] [--max-wait N]"],
                    "estimated_duration_sec": 0.0,
                }
            )
        )
        return 2

    min_dur = 0.0
    if "--min-duration" in sys.argv:
        idx = sys.argv.index("--min-duration")
        if idx + 1 < len(sys.argv):
            min_dur = float(sys.argv[idx + 1])

    max_wait = 0.0
    if "--max-wait" in sys.argv:
        idx = sys.argv.index("--max-wait")
        if idx + 1 < len(sys.argv):
            max_wait = float(sys.argv[idx + 1])

    result = validate_scene_file(sys.argv[1], min_duration_sec=min_dur, max_wait_sec=max_wait)
    print(json.dumps(result))
    return 0 if result["valid"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
