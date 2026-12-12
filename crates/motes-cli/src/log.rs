//! The log of a search: one JSON object per line, one line per model run, in the order of the unsharded search.

use crate::error::{CliError, Result};
use motes::search::parameter::{Candidate, Values};
use motes::search::run::{EvaluationRecord, Metrics};
use serde::{Deserialize, Serialize};
use std::path::Path;

/// One line of a search log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Row {
    /// The position of the record in the unsharded log, counted from zero: `candidate * replicates + replicate`.
    pub index: u64,
    /// The candidate's id, counted from zero.
    pub candidate: u64,
    /// The replicate, counted from zero.
    pub replicate: u32,
    /// The seed the model ran with.
    pub seed: u32,
    /// The searched parameters, in the model's order.
    pub parameters: Values,
    /// The metrics the run returned.
    pub metrics: Metrics,
    /// The share link that opens the run in the web app.
    pub link: String,
}

impl Row {
    /// The library's record of the run, without the index and link, which the library derives.
    #[must_use]
    pub fn record(&self) -> EvaluationRecord {
        EvaluationRecord {
            candidate: Candidate { id: self.candidate, values: self.parameters.clone() },
            replicate: self.replicate,
            seed: self.seed,
            metrics: self.metrics.clone(),
        }
    }
}

/// The lines of a log file with the row each holds.
///
/// # Errors
///
/// [`CliError::Failure`] when the file cannot be read or a line is not a row, naming the line.
pub fn read(path: &Path) -> Result<Vec<(String, Row)>> {
    let text = std::fs::read_to_string(path)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))?;
    text.lines()
        .enumerate()
        .filter(|(_, line)| !line.trim().is_empty())
        .map(|(number, line)| {
            let row: Row = serde_json::from_str(line).map_err(|error| {
                CliError::failure(format!("{}: line {}: {error}", path.display(), number + 1))
            })?;
            Ok((line.to_owned(), row))
        })
        .collect()
}

/// Writes text to a file.
///
/// # Errors
///
/// [`CliError::Failure`] naming the file when it cannot be written.
pub fn write(path: &Path, text: &str) -> Result<()> {
    std::fs::write(path, text)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))
}

fn csv_field(text: &str) -> String {
    if text.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_owned()
    }
}

/// The rows as CSV.
///
/// The columns are the index, candidate, replicate and seed, then `parameter.NAME` for each searched parameter and `metric.NAME` for each metric (so a parameter and a metric of one name stay apart), then the link. They are those of the first row.
///
/// # Errors
///
/// [`CliError::Failure`] when a row's columns differ from the first row's.
pub fn csv(rows: &[Row]) -> Result<String> {
    let Some(first) = rows.first() else { return Ok(String::new()) };
    let parameters: Vec<&str> = first.parameters.names().collect();
    let metrics: Vec<&str> = first.metrics.keys().map(String::as_str).collect();
    let mut header: Vec<String> =
        ["index", "candidate", "replicate", "seed"].map(str::to_owned).into();
    header.extend(parameters.iter().map(|name| format!("parameter.{name}")));
    header.extend(metrics.iter().map(|name| format!("metric.{name}")));
    header.push("link".to_owned());
    let mut text =
        format!("{}\n", header.iter().map(|name| csv_field(name)).collect::<Vec<_>>().join(","));
    for row in rows {
        let mut fields = vec![
            row.index.to_string(),
            row.candidate.to_string(),
            row.replicate.to_string(),
            row.seed.to_string(),
        ];
        for name in &parameters {
            let value = row.parameters.get(name).ok_or_else(|| {
                CliError::failure(format!("row {} has no parameter {name}", row.index))
            })?;
            fields.push(csv_field(&value.to_string()));
        }
        for name in &metrics {
            let value = row.metrics.get(*name).ok_or_else(|| {
                CliError::failure(format!("row {} has no metric {name}", row.index))
            })?;
            fields.push(serde_json::to_string(value)?);
        }
        fields.push(csv_field(&row.link));
        text.push_str(&fields.join(","));
        text.push('\n');
    }
    Ok(text)
}

/// Merges the lines of shard logs into the unsharded log: ordered by index, each line kept byte for byte.
///
/// The merge fails unless the indices run from zero without a gap or a duplicate, every row's index is `candidate * replicates + replicate` for one number of replicates, and the last candidate has all its replicates; `expect` also requires exactly that many rows, which catches a shard whose whole tail is missing.
///
/// # Errors
///
/// [`CliError::Failure`] naming the first problem.
pub fn merge(mut lines: Vec<(String, Row)>, expect: Option<u64>) -> Result<String> {
    lines.sort_by_key(|(_, row)| row.index);
    // No lines means one replicate, as a single run.
    let replicates_found = lines.iter().map(|(_, row)| u64::from(row.replicate) + 1).max();
    let replicates = replicates_found.unwrap_or(1);
    let mut expected = 0_u64;
    for (_, row) in &lines {
        if row.index < expected {
            return Err(CliError::failure(format!(
                "duplicate record: index {} appears twice",
                row.index
            )));
        }
        if row.index > expected {
            return Err(CliError::failure(format!(
                "gap: the records from index {expected} to {} are missing",
                row.index - 1
            )));
        }
        if row.candidate * replicates + u64::from(row.replicate) != row.index {
            return Err(CliError::failure(format!(
                "record {} is candidate {} replicate {}, which does not fit {replicates} replicates per candidate",
                row.index, row.candidate, row.replicate
            )));
        }
        expected += 1;
    }
    if !expected.is_multiple_of(replicates) {
        return Err(CliError::failure(format!(
            "gap: the last candidate has {} of its {replicates} replicates",
            expected % replicates
        )));
    }
    if let Some(count) = expect.filter(|count| *count != expected) {
        return Err(CliError::failure(format!("expected {count} records but found {expected}")));
    }
    Ok(lines.iter().fold(String::new(), |mut text, (line, _)| {
        text.push_str(line);
        text.push('\n');
        text
    }))
}
