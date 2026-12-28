//! A search driven a step at a time.
//!
//! The caller asks for runs, performs them anywhere and in any order (a pool of Web Workers, processes, machines) and tells their records back, and the log is exactly the one [`run_search`](motes::search::run::run_search) writes.
//!
//! The library's driver asks its executor to run each batch and waits for the results, which a single-threaded host cannot do while its runs happen elsewhere. So the step search replays the library's own driver, [`resume_from`], over the records known so far, through an executor that hands back the known records and stops at the first batch with a run not yet known: those runs are the frontier the caller is given. A replay rebuilds the searcher from the log, as resuming does, so the result is the library's by construction, whatever the order records come back in. Each completed batch costs one replay of the searcher (not of the model), so a search of `b` batches replays `b (b + 1) / 2` batches of searcher work in all.

use crate::request::{ModelSubject, SearchRequest, Shard, log_position};
use motes::search::objective::Evaluation;
use motes::search::parameter::{Candidate, Values};
use motes::search::replicates::replicate_seed;
use motes::search::run::{
    EvaluationRecord, Executor, Job, Metrics, Model, SearchOptions, SearchResult, Work, resume_from,
};
use motes::{Error, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, Mutex};

/// The refusal when an earlier panic left the frontier's state unusable.
fn poisoned() -> Error {
    Error::NotAllowed("an earlier panic left the search frontier unusable".to_owned())
}

/// One run the caller is asked to perform: the candidate, the replicate and the seed the model is to receive.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRequest {
    /// The candidate.
    pub candidate: Candidate,
    /// The replicate index, from zero.
    pub replicate: u32,
    /// The seed the model receives.
    pub seed: u32,
}

/// The outcome of a finished search, as plain data.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Outcome {
    /// The runs of the log this shard keeps, ordered by candidate then replicate; the whole log when unsharded.
    pub log: Vec<EvaluationRecord>,
    /// One evaluation per candidate with averaged, oriented objectives; `None` (left out of the JSON) for a shard, whose other runs are not known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evaluations: Option<Vec<Evaluation>>,
}

type Key = (u64, u32);

/// The executor of one replay: known runs come back from the log, a shard's runs of another shard come back as placeholders when the searcher never reads them, and the first batch with any other run stops the replay with those runs as the frontier.
struct Frontier {
    known: BTreeSet<Key>,
    shard: Shard,
    skip_foreign: bool,
    replicates: u32,
    seed: u32,
    objectives: Vec<String>,
    waiting: Mutex<Option<Vec<Job>>>,
}

/// The refusal that ends a replay at the frontier; the frontier itself is read from [`Frontier::waiting`], never from this message.
const AT_FRONTIER: &str = "the search waits for runs not yet told";

impl Frontier {
    fn foreign(&self, job: &Job) -> bool {
        self.skip_foreign
            && !self.shard.owns(log_position(job.candidate.id, job.replicate, self.replicates))
    }

    fn placeholder(&self, job: &Job) -> EvaluationRecord {
        EvaluationRecord {
            candidate: job.candidate.clone(),
            replicate: job.replicate,
            seed: replicate_seed(self.seed, job.replicate),
            metrics: self.objectives.iter().map(|name| (name.clone(), 0.0)).collect(),
        }
    }
}

impl Executor for Frontier {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> Result<Vec<EvaluationRecord>> {
        let missing: Vec<Job> = jobs
            .iter()
            .filter(|job| {
                !self.known.contains(&(job.candidate.id, job.replicate)) && !self.foreign(job)
            })
            .cloned()
            .collect();
        if !missing.is_empty() {
            *self.waiting.lock().map_err(|_| poisoned())? = Some(missing);
            return Err(Error::NotAllowed(AT_FRONTIER.to_owned()));
        }
        // The library's work returns the logged record after checking its values and seed against the run it replays into.
        jobs.iter()
            .map(|job| {
                if self.known.contains(&(job.candidate.id, job.replicate)) {
                    work(job)
                } else {
                    Ok(self.placeholder(job))
                }
            })
            .collect()
    }
}

/// A search whose runs the caller performs.
#[derive(Debug, Clone)]
pub struct SteppedSearch {
    request: SearchRequest,
    model: Option<ModelSubject>,
    options: SearchOptions,
    shard: Shard,
    known: BTreeMap<Key, EvaluationRecord>,
    /// Runs handed out and not yet told.
    issued: BTreeSet<Key>,
    /// The runs of the current frontier, or `None` until the next replay.
    frontier: Option<Vec<Job>>,
    finished: Option<SearchResult>,
}

impl SteppedSearch {
    /// A search at its start.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for an invalid request, including settings the searcher refuses and an objective that is a statistic of runs the request does not observe.
    pub fn new(request: SearchRequest) -> Result<Self> {
        let subject = request.subject().resolve()?;
        if let Some(model) = &subject.model {
            request.objectives.iter().try_for_each(|spec| model.check_observed(&spec.name))?;
        }
        let shard = request.shard.unwrap_or(Shard::WHOLE).validate()?;
        // Never called: the frontier executor answers every run from the log or stops the replay.
        let evaluate: Arc<Model> = Arc::new(|_: &Values, _: u32| {
            Err(Error::NotAllowed("a stepped search evaluates nothing itself".to_owned()))
        });
        let options = SearchOptions::new(
            subject.space,
            request.objectives.clone(),
            request.factory(),
            evaluate,
            request.budget,
            request.replicates(),
            request.seed,
        )
        .with_batch_size(request.batch_size())
        .with_aggregate(request.aggregate());
        let mut search = Self {
            request,
            model: subject.model,
            options,
            shard,
            known: BTreeMap::new(),
            issued: BTreeSet::new(),
            frontier: None,
            finished: None,
        };
        search.advance()?;
        Ok(search)
    }

    /// The model the runs are of, `None` when the caller evaluates them.
    #[must_use]
    pub const fn model(&self) -> Option<&ModelSubject> {
        self.model.as_ref()
    }

    /// Replays the search over the known runs when the current frontier is exhausted.
    fn advance(&mut self) -> Result<()> {
        if self.finished.is_some() || self.frontier.is_some() {
            return Ok(());
        }
        let frontier = Arc::new(Frontier {
            known: self.known.keys().copied().collect(),
            shard: self.shard,
            skip_foreign: !self.request.searcher.is_adaptive(),
            replicates: self.options.replicates,
            seed: self.options.search_seed,
            objectives: self.options.objectives.iter().map(|spec| spec.name.clone()).collect(),
            waiting: Mutex::new(None),
        });
        let executor: Arc<dyn Executor> = frontier.clone();
        let options = self.options.clone().with_executor(executor);
        let log: Vec<EvaluationRecord> = self.known.values().cloned().collect();
        let result = resume_from(&options, &log);
        let waiting = frontier.waiting.lock().map_err(|_| poisoned())?.take();
        match (result, waiting) {
            (Ok(result), _) => self.finished = Some(result),
            (Err(_), Some(jobs)) => self.frontier = Some(jobs),
            (Err(error), None) => return Err(error),
        }
        Ok(())
    }

    /// Whether every run has been told and the search is over.
    #[must_use]
    pub const fn is_done(&self) -> bool {
        self.finished.is_some()
    }

    /// Checks that a run of the search's model reports every objective, so a metric nobody reports is refused at the first run rather than once a whole batch is known.
    fn check_objectives(&self, metrics: &Metrics) -> Result<()> {
        self.model.iter().try_for_each(|model| {
            let mut objectives = self.options.objectives.iter();
            objectives.try_for_each(|spec| model.check_metric(metrics, &spec.name))
        })
    }

    /// Hands out up to `count` runs of the frontier not yet handed out. None when the search is done, or when every run of the frontier is out and the search waits for their records.
    ///
    /// # Errors
    ///
    /// Whatever replaying the search returns.
    pub fn ask(&mut self, count: usize) -> Result<Vec<RunRequest>> {
        self.advance()?;
        let Some(frontier) = &self.frontier else {
            return Ok(Vec::new());
        };
        let runs: Vec<RunRequest> = frontier
            .iter()
            .filter(|job| {
                let key = (job.candidate.id, job.replicate);
                !self.issued.contains(&key) && !self.known.contains_key(&key)
            })
            .take(count)
            .map(|job| RunRequest {
                candidate: job.candidate.clone(),
                replicate: job.replicate,
                seed: replicate_seed(self.options.search_seed, job.replicate),
            })
            .collect();
        self.issued.extend(runs.iter().map(|run| (run.candidate.id, run.replicate)));
        Ok(runs)
    }

    /// Takes the records of runs handed out, in any order.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] for a record of a run not handed out or already told, with other values or another seed than the run handed out, or with a metric that is not finite or without an objective of the search.
    pub fn tell(&mut self, records: Vec<EvaluationRecord>) -> Result<()> {
        for record in records {
            let key = (record.candidate.id, record.replicate);
            let asked = self
                .frontier
                .iter()
                .flatten()
                .find(|job| (job.candidate.id, job.replicate) == key)
                .filter(|_| self.issued.contains(&key))
                .ok_or_else(|| {
                    Error::Range(format!(
                        "candidate {} replicate {} was not handed out or was already told",
                        key.0, key.1
                    ))
                })?;
            if asked.candidate.values != record.candidate.values
                || replicate_seed(self.options.search_seed, record.replicate) != record.seed
            {
                return Err(Error::LogMismatch { candidate: key.0, replicate: key.1 });
            }
            if let Some((name, _)) = record.metrics.iter().find(|(_, value)| !value.is_finite()) {
                return Err(Error::Range(format!("metric {name} is not finite")));
            }
            self.check_objectives(&record.metrics)?;
            self.issued.remove(&key);
            self.known.insert(key, record);
        }
        let complete = self.frontier.as_ref().is_some_and(|jobs| {
            jobs.iter().all(|job| self.known.contains_key(&(job.candidate.id, job.replicate)))
        });
        if complete {
            self.frontier = None;
            self.advance()?;
        }
        Ok(())
    }

    /// Performs every run of the frontier with the model and tells the records, returning them: one batch of a search over a registered model.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when the search has no model; whatever the model or the search returns.
    pub fn run_batch(&mut self) -> Result<Vec<EvaluationRecord>> {
        let model = self.model.clone().ok_or_else(|| {
            Error::Range("a search over a space is evaluated by the caller".to_owned())
        })?;
        let runs = self.ask(usize::MAX)?;
        let records = runs
            .into_iter()
            .map(|run| {
                let metrics = model.evaluate(&run.candidate.values, run.seed)?;
                self.check_objectives(&metrics)?;
                Ok(EvaluationRecord {
                    candidate: run.candidate,
                    replicate: run.replicate,
                    seed: run.seed,
                    metrics,
                })
            })
            .collect::<Result<Vec<_>>>()?;
        self.tell(records.clone())?;
        Ok(records)
    }

    /// The outcome once the search is done.
    ///
    /// # Errors
    ///
    /// [`Error::NotAllowed`] while runs remain.
    pub fn outcome(&self) -> Result<Outcome> {
        let result = self
            .finished
            .as_ref()
            .ok_or_else(|| Error::NotAllowed("the search is not done".to_owned()))?;
        let replicates = self.options.replicates;
        let log = result
            .log
            .iter()
            .filter(|record| {
                self.shard.owns(log_position(record.candidate.id, record.replicate, replicates))
            })
            .cloned()
            .collect();
        let evaluations = (self.shard.count == 1).then(|| result.evaluations.clone());
        Ok(Outcome { log, evaluations })
    }
}

/// Runs a search over a registered model to the end.
///
/// # Errors
///
/// As [`SteppedSearch::new`] and [`SteppedSearch::run_batch`].
pub fn run_model_search(request: SearchRequest) -> Result<Outcome> {
    let mut search = SteppedSearch::new(request)?;
    while !search.is_done() {
        search.run_batch()?;
    }
    search.outcome()
}

/// Performs one run of a search over a registered model, as a worker given the plain request and the run does.
///
/// # Errors
///
/// [`Error::Range`] when the request names no model or is invalid; whatever the model returns.
pub fn evaluate_run(request: &SearchRequest, run: &RunRequest) -> Result<EvaluationRecord> {
    let subject = request.subject().resolve()?;
    let model = subject.model.ok_or_else(|| {
        Error::Range("a search over a space is evaluated by the caller".to_owned())
    })?;
    let metrics: Metrics = model.evaluate(&run.candidate.values, run.seed)?;
    Ok(EvaluationRecord {
        candidate: run.candidate.clone(),
        replicate: run.replicate,
        seed: run.seed,
        metrics,
    })
}

/// Merges the logs of the shards of one search into the unsharded log, ordered by candidate then replicate.
///
/// # Errors
///
/// [`Error::Range`] when a run appears twice, a candidate is missing between the first and the last, or the candidates do not all have the same replicates from zero.
pub fn merge_logs(logs: Vec<Vec<EvaluationRecord>>) -> Result<Vec<EvaluationRecord>> {
    let mut merged: BTreeMap<Key, EvaluationRecord> = BTreeMap::new();
    for record in logs.into_iter().flatten() {
        let key = (record.candidate.id, record.replicate);
        if merged.insert(key, record).is_some() {
            return Err(Error::Range(format!(
                "candidate {} replicate {} appears in more than one log",
                key.0, key.1
            )));
        }
    }
    let replicates =
        merged.keys().map(|(_, replicate)| *replicate).max().map_or(0, |last| last + 1);
    for (position, key) in merged.keys().enumerate() {
        let expected = u64::try_from(position)
            .map_err(|_| Error::Range("too many runs to number".to_owned()))?;
        if log_position(key.0, key.1, replicates) != expected {
            return Err(Error::Range(format!(
                "the logs lack a run before candidate {} replicate {}",
                key.0, key.1
            )));
        }
    }
    let runs = u64::try_from(merged.len())
        .map_err(|_| Error::Range("too many runs to number".to_owned()))?;
    if !runs.is_multiple_of(u64::from(replicates.max(1))) {
        return Err(Error::Range("the last candidate lacks replicates".to_owned()));
    }
    Ok(merged.into_values().collect())
}
