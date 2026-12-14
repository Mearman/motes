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
    """Single-tier registry ids match template documents; multi-tier models are partitioned."""
    all_models = motes.models.list()
    single_tier = sorted(model["id"] for model in all_models if not model.get("multiTier", False))
    multi_tier = sorted(model["id"] for model in all_models if model.get("multiTier", False))
    expect.equal(documented(), single_tier)
    expect.equal(multi_tier, ["heavens-river"])


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
