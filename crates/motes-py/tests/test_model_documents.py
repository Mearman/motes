# Copyright 2026 Joseph Mearman
"""Every registered model has a template document, or is named as still to port.

`src/models/models-pending.json` lists the ids still to port until the last model is ported.
The list can only shrink, and the last batch deletes it together with the subtraction here.
"""

from __future__ import annotations

import json
from pathlib import Path

import motes

from . import expect

MODELS = Path(__file__).resolve().parents[3] / "src" / "models"
DOCUMENTS = MODELS / "documents"
PENDING = MODELS / "models-pending.json"


def documented() -> list[str]:
    """Return the ids that have a document, from the files' names."""
    return sorted(path.stem for path in DOCUMENTS.glob("*.json"))


def pending() -> list[str]:
    """Return the ids named as still to port."""
    listed: list[str] = json.loads(PENDING.read_text(encoding="utf-8"))["pending"]
    return listed


def test_every_registered_model_is_documented_or_pending_and_no_other_is() -> None:
    """The registry's ids are the documents' and the pending list's together."""
    registered = sorted(model["id"] for model in motes.models.list())
    expect.equal(sorted([*documented(), *pending()]), registered)


def test_a_pending_id_is_listed_once_and_has_no_document() -> None:
    """The pending list only shrinks: a model with a document is not on it."""
    ids = pending()
    expect.equal(len(set(ids)), len(ids))
    expect.equal([model_id for model_id in ids if model_id in documented()], [])


def test_a_document_is_named_by_its_registered_id() -> None:
    """Each document's name is the id of its file."""
    names = {
        model_id: json.loads((DOCUMENTS / f"{model_id}.json").read_text(encoding="utf-8"))["name"]
        for model_id in documented()
    }
    expect.equal(names, {model_id: model_id for model_id in documented()})
