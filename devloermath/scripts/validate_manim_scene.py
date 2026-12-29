"""Strict AST-based static validator for Gemini-generated Manim CE scenes.

Checks:
1. Valid Python syntax (ast.parse).
2. Only allowlisted safe imports (manim, math, numpy, random, etc.).
3. No dangerous builtins/calls (eval, exec, __import__, open, subprocess, etc.).
4. Defines at least one Manim Scene subclass with a construct(self) method.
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


def validate_scene_source(source: str) -> dict:
    errors: list[str] = []
    if not source or not source.strip():
        return {"valid": False, "errors": ["Scene source code is empty."], "scene_classes": []}

    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return {
            "valid": False,
            "errors": [f"SyntaxError at line {exc.lineno}: {exc.msg}"],
            "scene_classes": [],
        }

    scene_classes: list[str] = []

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

    return {
        "valid": len(errors) == 0,
        "errors": errors,
        "scene_classes": scene_classes,
    }


def validate_scene_file(file_path: str | Path) -> dict:
    path = Path(file_path)
    if not path.exists():
        return {"valid": False, "errors": [f"Scene file not found: {path}"], "scene_classes": []}
    source = path.read_text(encoding="utf-8")
    return validate_scene_source(source)


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"valid": False, "errors": ["Usage: validate_manim_scene.py <scene.py>"]}))
        return 2

    result = validate_scene_file(sys.argv[1])
    print(json.dumps(result))
    return 0 if result["valid"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
