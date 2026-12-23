# Copyright 2026 Joseph Mearman
"""The Python the models' templates print reproduces the registered models' worlds on the wheel."""

from __future__ import annotations

from . import expect
from ._manifest import fnv1a64, load_manifest
from .test_document_corpus import build_of, corpus_directory


def test_every_printed_python_model_reproduces_the_registered_world() -> None:
    """Each model's snapshot after the committed ticks matches v3_manifest crossLanguageModels."""
    digests = load_manifest()["crossLanguageModels"]
    for model, entry in digests["models"].items():
        world = build_of(corpus_directory() / f"{model}.py")(digests["seed"], None)
        world.run(digests["ticks"])
        expect.equal(fnv1a64(world.serialise()), entry["digest"])
