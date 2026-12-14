//! Every registered model has source to show: a template document in `src/models/documents`, named by the model's id, or, for a model the document dialect cannot express yet (a multi-tier atlas), a TypeScript and a Python program in `src/models/programs`, which the unit tests of each language hold to the model's world. A document is only ever a single-tier model's.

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

/// The ids that have a program, which are the files of `src/models/programs` that end in `.ts.txt`, each with its Python twin.
fn programs() -> Result<BTreeSet<String>, Box<dyn std::error::Error>> {
    let directory = models_directory().join("programs");
    let mut found = BTreeSet::new();
    for entry in std::fs::read_dir(&directory)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if let Some(id) = name.strip_suffix(".ts.txt") {
            let python = directory.join(format!("{id}.py.txt"));
            assert!(python.is_file(), "{id} has a TypeScript program but no Python program");
            found.insert(id.to_owned());
        }
    }
    Ok(found)
}

#[test]
fn every_model_has_source_to_show_and_only_a_multi_tier_model_has_a_program_alone() -> TestResult {
    let documented: BTreeSet<String> = documents()?.into_iter().map(|(id, _)| id).collect();
    let (single_tier, multi_tier) = partitioned_models()?;
    let programmed = programs()?;
    let all: BTreeSet<String> = single_tier.union(&multi_tier).cloned().collect();
    let sourced: BTreeSet<String> = documented.union(&programmed).cloned().collect();
    assert_eq!(sourced, all, "models with no document and no program, or a source for no model");
    // The dialect has no tier or atlas, so exactly the multi-tier models lack a document; a single-tier model is always documented.
    assert_eq!(documented, single_tier);
    assert_eq!(programmed, multi_tier);
    Ok(())
}

#[test]
fn a_document_declares_the_id_of_its_file() -> TestResult {
    let wrong: Vec<(String, String)> =
        documents()?.into_iter().filter(|(id, name)| id != name).collect();
    assert!(wrong.is_empty(), "documents whose name is not their file's: {wrong:?}");
    Ok(())
}
