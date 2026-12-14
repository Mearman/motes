//! Every registered model has source to show: a template document in `src/models/documents`, named by the model's id, or, for a model the document dialect cannot express yet (a multi-tier atlas), a TypeScript and a Python program in `examples` that the manifest's `crossLanguageModels` holds to the model's world. A document is only ever a single-tier model's.

use motes::model::{instantiate, models};
use motes::search::parameter::Values;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn models_directory() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("src").join("models")
}

fn partitioned_models() -> Result<(BTreeSet<String>, BTreeSet<String>), Box<dyn std::error::Error>>
{
    let mut single_tier = BTreeSet::new();
    let mut multi_tier = BTreeSet::new();
    for model in models()? {
        if instantiate(&model, &Values::new(), 1)?.tier_count() > 1 {
            multi_tier.insert(model.id);
        } else {
            single_tier.insert(model.id);
        }
    }
    Ok((single_tier, multi_tier))
}

/// The ids that have a document, with the `name` each document declares.
fn documents() -> Result<Vec<(String, String)>, Box<dyn std::error::Error>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(models_directory().join("documents"))? {
        let path = entry?.path();
        if path.extension().is_some_and(|extension| extension == "json") {
            let stem = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .ok_or("a document file name is not text")?
                .to_owned();
            let document: Value = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
            let name = document
                .get("name")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("{stem}.json declares no name"))?
                .to_owned();
            found.push((stem, name));
        }
    }
    Ok(found)
}

/// The ids of the models that have a program, and the module of each one's Python source, from the manifest's cross-language models.
fn programs() -> Result<Vec<(String, String)>, Box<dyn std::error::Error>> {
    let manifest: Value = serde_json::from_str(&std::fs::read_to_string(
        models_directory()
            .join("..")
            .join("..")
            .join("crates")
            .join("motes")
            .join("tests")
            .join("golden")
            .join("v3_manifest.json"),
    )?)?;
    let entries = manifest
        .get("crossLanguageModels")
        .and_then(|section| section.get("models"))
        .and_then(Value::as_object)
        .ok_or("the manifest has no crossLanguageModels.models")?;
    entries
        .iter()
        .map(|(id, entry)| {
            let module = entry
                .get("module")
                .and_then(Value::as_str)
                .ok_or_else(|| format!("{id} names no module"))?;
            Ok((id.clone(), module.to_owned()))
        })
        .collect()
}

fn examples_directory() -> PathBuf {
    models_directory().join("..").join("..").join("examples")
}

#[test]
fn every_model_has_source_to_show_and_only_a_multi_tier_model_has_a_program_alone() -> TestResult {
    let documented: BTreeSet<String> = documents()?.into_iter().map(|(id, _)| id).collect();
    let (single_tier, multi_tier) = partitioned_models()?;
    let mut programmed = BTreeSet::new();
    for (id, module) in programs()? {
        let typescript = examples_directory().join("typescript").join(format!("{id}.ts"));
        let python = examples_directory().join("python").join(format!("{module}.py"));
        assert!(typescript.is_file(), "{id} has no TypeScript program at {}", typescript.display());
        assert!(python.is_file(), "{id} has no Python program at {}", python.display());
        programmed.insert(id);
    }
    let all: BTreeSet<String> = single_tier.union(&multi_tier).cloned().collect();
    let sourced: BTreeSet<String> = documented.union(&programmed).cloned().collect();
    assert_eq!(sourced, all, "models with no document and no program, or a source for no model");
    // The dialect has no tier or atlas, so exactly the multi-tier models lack a document; a single-tier model is always documented.
    assert_eq!(documented, single_tier);
    assert!(multi_tier.is_subset(&programmed), "a multi-tier model has no program");
    Ok(())
}

#[test]
fn a_document_declares_the_id_of_its_file() -> TestResult {
    let wrong: Vec<(String, String)> =
        documents()?.into_iter().filter(|(id, name)| id != name).collect();
    assert!(wrong.is_empty(), "documents whose name is not their file's: {wrong:?}");
    Ok(())
}
