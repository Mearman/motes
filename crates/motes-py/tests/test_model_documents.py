# Copyright 2026 Joseph Mearman
"""Every registered model has source to show: a template document, multi-tier or not."""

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


def test_every_model_has_a_document_and_none_has_a_program_in_its_place() -> None:
    """Every registered model, multi-tier or not, has a template document and no program."""
    expect.equal(documented(), sorted(model["id"] for model in motes.models.list()))
    expect.true(not PROGRAMS.exists(), "src/models/programs holds no program")


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
