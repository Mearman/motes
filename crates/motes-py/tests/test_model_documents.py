# Copyright 2026 Joseph Mearman
"""Every registered model has source to show: a document, or programs for a model the dialect cannot express."""

from __future__ import annotations

import json
from pathlib import Path

import motes

from . import expect
from ._manifest import load_manifest

ROOT = Path(__file__).resolve().parents[3]
DOCUMENTS = ROOT / "src" / "models" / "documents"
EXAMPLES = ROOT / "examples"


def documented() -> list[str]:
    """Return the ids that have a document, from the files' names."""
    return sorted(path.stem for path in DOCUMENTS.glob("*.json"))


def programmed() -> dict[str, str]:
    """Return the module of the Python program of each model the manifest holds a program to."""
    models = load_manifest()["crossLanguageModels"]["models"]
    return {model_id: entry["module"] for model_id, entry in models.items()}


def test_every_registered_model_has_source_and_only_a_multi_tier_model_has_programs_alone() -> None:
    """A model has a document or a TypeScript and a Python program, and only a multi-tier model lacks a document."""
    all_models = motes.models.list()
    programs = programmed()
    for model_id, module in programs.items():
        assert (EXAMPLES / "typescript" / f"{model_id}.ts").is_file(), model_id
        assert (EXAMPLES / "python" / f"{module}.py").is_file(), model_id
    expect.equal(sorted({*documented(), *programs}), sorted(model["id"] for model in all_models))
    expect.equal(
        documented(), sorted(model["id"] for model in all_models if not model.get("multiTier", False))
    )
    for model in all_models:
        if model.get("multiTier", False):
            assert model["id"] in programs, model["id"]


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
