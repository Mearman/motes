//! The log of a search: one JSON object per line, one line per model run, in the order of the unsharded search.

use crate::error::{CliError, Result};
use crate::shard::record_index;
use motes::model::link::RunLinks;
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
    /// The row of a run, with the share link that opens it. The index counts `replicates` per candidate.
    ///
    /// # Errors
    ///
    /// Whatever [`RunLinks::link`] returns.
    pub fn of(record: EvaluationRecord, replicates: u32, links: &mut RunLinks<'_>) -> Result<Self> {
        let EvaluationRecord { candidate, replicate, seed, metrics } = record;
        Ok(Self {
            index: record_index(candidate.id, replicate, replicates),
            candidate: candidate.id,
            replicate,
            seed,
            link: links.link(&candidate.values, seed)?,
            parameters: candidate.values,
            metrics,
        })
    }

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
    rows(path, decoded(path, &load(path)?)?)
}

/// What every row begins with, which tells a row cut short from a file that is no log.
const ROW_START: &str = "{\"index\":";

/// The rows of a log a search was writing when it stopped, which can end in the middle of a line, and whether it does: that run is not among the rows.
///
/// # Errors
///
/// As [`read`], except for a last line cut short.
pub fn read_unfinished(path: &Path) -> Result<(Vec<(String, Row)>, bool)> {
    let bytes = load(path)?;
    // The cut can fall inside a character, so only what precedes the last line is decoded before it is known to be cut short.
    let ends = bytes.iter().rposition(|byte| *byte == b'\n').map_or(0, |at| at + 1);
    let (whole, last) = bytes.split_at(ends);
    let start = ROW_START.as_bytes();
    let begins_a_row = !last.is_empty() && (last.starts_with(start) || start.starts_with(last));
    let cut_short = begins_a_row
        && match std::str::from_utf8(last) {
            Ok(text) => serde_json::from_str::<Row>(text).is_err(),
            // A character cut at the end of the file is a write that stopped, and a byte no character has, with more after it, is a file that is corrupt.
            Err(error) if error.error_len().is_none() => true,
            Err(error) => {
                return Err(CliError::failure(format!("{}: {error}", path.display())));
            }
        };
    let kept = if cut_short { whole } else { &bytes[..] };
    Ok((rows(path, decoded(path, kept)?)?, cut_short))
}

fn load(path: &Path) -> Result<Vec<u8>> {
    std::fs::read(path).map_err(|error| CliError::failure(format!("{}: {error}", path.display())))
}

fn decoded<'a>(path: &Path, bytes: &'a [u8]) -> Result<&'a str> {
    std::str::from_utf8(bytes)
        .map_err(|error| CliError::failure(format!("{}: {error}", path.display())))
}

fn rows(path: &Path, text: &str) -> Result<Vec<(String, Row)>> {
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

fn csv_field(text: &str) -> String {
    if text.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text.to_owned()
    }
}

/// Writes rows as the lines of a CSV file, one at a time.
///
/// The columns are the index, candidate, replicate and seed, then `parameter.NAME` for each searched parameter and `metric.NAME` for each metric (so a parameter and a metric of one name stay apart), then the link. They are those of the first row, whose text begins with the header.
#[derive(Debug, Default)]
pub struct Csv {
    columns: Option<Columns>,
}

#[derive(Debug)]
struct Columns {
    parameters: Vec<String>,
    metrics: Vec<String>,
}

impl Columns {
    fn of(row: &Row) -> Self {
        Self {
            parameters: row.parameters.names().map(str::to_owned).collect(),
            metrics: row.metrics.keys().cloned().collect(),
        }
    }

    fn header(&self) -> String {
        let named = |kind: &'static str, names: &[String]| -> Vec<String> {
            names.iter().map(|name| csv_field(&format!("{kind}.{name}"))).collect()
        };
        let mut header: Vec<String> =
            ["index", "candidate", "replicate", "seed"].map(str::to_owned).into();
        header.extend(named("parameter", &self.parameters));
        header.extend(named("metric", &self.metrics));
        header.push("link".to_owned());
        format!("{}\n", header.join(","))
    }

    fn line(&self, row: &Row) -> Result<String> {
        let mut fields = vec![
            row.index.to_string(),
            row.candidate.to_string(),
            row.replicate.to_string(),
            row.seed.to_string(),
        ];
        for name in &self.parameters {
            let value = row.parameters.get(name).ok_or_else(|| {
                CliError::failure(format!("row {} has no parameter {name}", row.index))
            })?;
            fields.push(csv_field(&value.to_string()));
        }
        for name in &self.metrics {
            let value = row.metrics.get(name).ok_or_else(|| {
                CliError::failure(format!("row {} has no metric {name}", row.index))
            })?;
            fields.push(serde_json::to_string(value)?);
        }
        fields.push(csv_field(&row.link));
        Ok(format!("{}\n", fields.join(",")))
    }
}

impl Csv {
    /// The text the next row adds to the file.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] when the row lacks a column of the first.
    pub fn add(&mut self, row: &Row) -> Result<String> {
        if let Some(columns) = &self.columns {
            return columns.line(row);
        }
        let columns = Columns::of(row);
        let text = format!("{}{}", columns.header(), columns.line(row)?);
        self.columns = Some(columns);
        Ok(text)
    }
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
