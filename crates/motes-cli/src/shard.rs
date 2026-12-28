//! Splitting a search into shards that reproduce the unsharded log exactly.
//!
//! The log of a search is a sequence of records ordered by candidate and then replicate. Record number `candidate * replicates + replicate`, counted from zero, is its `index`. Shard `i/n` (with `1 <= i <= n`) keeps the records whose index leaves remainder `i - 1` on division by `n`, so the shards are disjoint and together cover every record, and merging them by index gives the unsharded log byte for byte.
//!
//! A searcher that proposes the same candidates whatever the results are (grid, random, lhs, sobol) lets a shard skip every record that is not its own. An adaptive searcher (annealing, genetic, nsga2, cmaes, bayesian) proposes each batch from the results of the last, so a shard has to run every record to reach the same candidates and only keeps its own slice: it reproduces its part of the log exactly, but gains no speed.

use motes::Result;
use motes::search::replicates::replicate_seed;
use motes::search::run::{EvaluationRecord, Executor, Job, Work};
use std::sync::Arc;

/// One shard of a search.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Shard {
    /// Which shard, counting from zero.
    pub position: u64,
    /// How many shards there are, at least one.
    pub count: u64,
}

impl Shard {
    /// The whole search as one shard.
    pub const WHOLE: Self = Self { position: 0, count: 1 };

    /// Reads `i/n`.
    ///
    /// # Errors
    ///
    /// A message for clap unless `i` and `n` are integers with `1 <= i <= n`.
    pub fn parse(text: &str) -> core::result::Result<Self, String> {
        let invalid = || format!("{text:?} is not i/n with 1 <= i <= n, as in 2/3");
        let (position, count) = text.split_once('/').ok_or_else(invalid)?;
        let position: u64 = position.parse().map_err(|_| invalid())?;
        let count: u64 = count.parse().map_err(|_| invalid())?;
        if position < 1 || position > count {
            return Err(invalid());
        }
        Ok(Self { position: position - 1, count })
    }

    /// Whether the record with this index belongs to the shard.
    #[must_use]
    pub const fn owns(&self, index: u64) -> bool {
        index % self.count == self.position
    }
}

/// The index of a record in the unsharded log.
#[must_use]
pub fn record_index(candidate: u64, replicate: u32, replicates: u32) -> u64 {
    candidate * u64::from(replicates) + u64::from(replicate)
}

/// Runs only the jobs of one shard through an inner executor and fills the rest of each batch with placeholders that carry zero for every objective, which a searcher that ignores results (see the module documentation) never reads and the log never keeps. With `evaluate_all` the placeholders are not used and every job runs.
pub struct ShardExecutor {
    inner: Arc<dyn Executor>,
    shard: Shard,
    replicates: u32,
    search_seed: u32,
    objectives: Vec<String>,
    evaluate_all: bool,
}

impl ShardExecutor {
    /// A sharding executor over `inner`.
    #[must_use]
    pub fn new(
        inner: Arc<dyn Executor>,
        shard: Shard,
        replicates: u32,
        search_seed: u32,
        objectives: Vec<String>,
        evaluate_all: bool,
    ) -> Self {
        Self { inner, shard, replicates, search_seed, objectives, evaluate_all }
    }

    fn owns(&self, job: &Job) -> bool {
        self.shard.owns(record_index(job.candidate.id, job.replicate, self.replicates))
    }
}

impl Executor for ShardExecutor {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> Result<Vec<EvaluationRecord>> {
        if self.evaluate_all || self.shard.count == 1 {
            return self.inner.map(jobs, work);
        }
        let own: Vec<Job> = jobs.iter().filter(|job| self.owns(job)).cloned().collect();
        let mut computed = self.inner.map(&own, work)?.into_iter();
        Ok(jobs
            .iter()
            .filter_map(|job| {
                if self.owns(job) {
                    computed.next()
                } else {
                    Some(EvaluationRecord {
                        candidate: job.candidate.clone(),
                        replicate: job.replicate,
                        seed: replicate_seed(self.search_seed, job.replicate),
                        metrics: self.objectives.iter().map(|name| (name.clone(), 0.0)).collect(),
                    })
                }
            })
            .collect())
    }
}
