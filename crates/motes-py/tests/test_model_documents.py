# Copyright 2026 Joseph Mearman
"""Every registered model has source to show: a document, or programs the dialect cannot express."""

from __future__ import annotations

import json
from pathlib import Path

import motes

from . import expect

MODELS = Path(__file__).resolve().parents[3] / "src" / "models"
DOCUMENTS = MODELS / "documents"
PROGRAMS = MODELS / "programs"


def documented() -> list[str]:
    """Return the ids that have a document, from the files' names."""
    return sorted(path.stem for path in DOCUMENTS.glob("*.json"))


def programmed() -> list[str]:
    """Return the ids that have a program, from the files' names, each with its Python twin."""
    ids = sorted(path.name.removesuffix(".ts.txt") for path in PROGRAMS.glob("*.ts.txt"))
    missing = [model_id for model_id in ids if not (PROGRAMS / f"{model_id}.py.txt").is_file()]
    expect.equal(missing, [])
    return ids


def test_every_model_has_source_and_only_a_multi_tier_model_has_programs_alone() -> None:
    """A model has a document or a pair of programs; only a multi-tier model lacks a document."""
    all_models = motes.models.list()
    expect.equal(
        sorted({*documented(), *programmed()}),
        sorted(model["id"] for model in all_models),
    )
    expect.equal(
        documented(),
        sorted(model["id"] for model in all_models if not model.get("multiTier", False)),
    )
    expect.equal(
        programmed(),
        sorted(model["id"] for model in all_models if model.get("multiTier", False)),
    )


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
