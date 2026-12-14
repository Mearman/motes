//! Every registered model has a template document in `src/models/documents`, named by the model's id, and every document is a registered model's.

use motes::model::models;
use serde_json::Value;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

type TestResult = Result<(), Box<dyn std::error::Error>>;

fn models_directory() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("src").join("models")
}

fn registered() -> Result<BTreeSet<String>, Box<dyn std::error::Error>> {
    Ok(models()?.into_iter().map(|model| model.id).collect())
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

#[test]
fn every_registered_model_has_a_document_and_every_document_a_registered_model() -> TestResult {
    let documented: BTreeSet<String> = documents()?.into_iter().map(|(id, _)| id).collect();
    assert_eq!(documented, registered()?);
    Ok(())
}

#[test]
fn a_document_declares_the_id_of_its_file() -> TestResult {
    let wrong: Vec<(String, String)> =
        documents()?.into_iter().filter(|(id, name)| id != name).collect();
    assert!(wrong.is_empty(), "documents whose name is not their file's: {wrong:?}");
    Ok(())
}
