# Copyright 2026 Joseph Mearman
"""Every registered model has a template document, and every document is a registered model's."""

from __future__ import annotations

import json
from pathlib import Path

import motes

from . import expect

MODELS = Path(__file__).resolve().parents[3] / "src" / "models"
DOCUMENTS = MODELS / "documents"


def documented() -> list[str]:
    """Return the ids that have a document, from the files' names."""
    return sorted(path.stem for path in DOCUMENTS.glob("*.json"))


def test_every_registered_model_is_documented_and_no_other_is() -> None:
    """The registry's ids are the documents'."""
    registered = sorted(model["id"] for model in motes.models.list())
    expect.equal(documented(), registered)


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
