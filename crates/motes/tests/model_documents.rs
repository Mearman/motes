//! Every registered model has a template document in `src/models/documents`, named by the model's id. Until the last model is ported, `src/models/models-pending.json` names the ids still to port. The list can only shrink: a pending id has no document, every registered id is documented or pending, and the last batch deletes the file together with the subtraction below.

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

fn pending() -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let list: Value = serde_json::from_str(&std::fs::read_to_string(
        models_directory().join("models-pending.json"),
    )?)?;
    list.get("pending")
        .and_then(Value::as_array)
        .ok_or("models-pending.json has no pending list")?
        .iter()
        .map(|id| Ok(id.as_str().ok_or("a pending id is not text")?.to_owned()))
        .collect()
}

#[test]
fn every_registered_model_has_a_document_and_every_document_a_registered_model() -> TestResult {
    let documented: BTreeSet<String> = documents()?.into_iter().map(|(id, _)| id).collect();
    let pending: BTreeSet<String> = pending()?.into_iter().collect();
    let mut accounted = documented;
    accounted.extend(pending);
    assert_eq!(accounted, registered()?);
    Ok(())
}

#[test]
fn a_pending_id_is_listed_once_and_has_no_document() -> TestResult {
    let pending = pending()?;
    let unique: BTreeSet<&String> = pending.iter().collect();
    assert_eq!(unique.len(), pending.len(), "a pending id is listed twice");
    let documented: BTreeSet<String> = documents()?.into_iter().map(|(id, _)| id).collect();
    let both: Vec<&String> = pending.iter().filter(|id| documented.contains(*id)).collect();
    assert!(both.is_empty(), "documented and still pending: {both:?}");
    Ok(())
}

#[test]
fn a_document_declares_the_id_of_its_file() -> TestResult {
    let wrong: Vec<(String, String)> =
        documents()?.into_iter().filter(|(id, name)| id != name).collect();
    assert!(wrong.is_empty(), "documents whose name is not their file's: {wrong:?}");
    Ok(())
}
