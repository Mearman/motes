//! An executor that runs jobs on several threads and returns the results in the order of the jobs.

use crate::error::{Error, Result};
use crate::search::run::{EvaluationRecord, Executor, Job, Work};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread;

/// Runs the work of each job on a fixed number of `std::thread` workers.
///
/// Workers claim jobs in order from a shared counter and the results are returned in the order of the jobs, so the outcome never depends on which worker finished first. When several jobs fail, the error of the earliest job is returned: every job before a failing one has been claimed already and runs to completion, so that error does not depend on scheduling either.
///
/// ```
/// use motes::search::run::{Executor, Job};
/// use motes::search::threaded::ThreadedExecutor;
///
/// let executor = ThreadedExecutor::new(4)?;
/// assert_eq!(executor.map(&[], &|_: &Job| unreachable!("no jobs"))?.len(), 0);
/// # Ok::<(), motes::Error>(())
/// ```
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ThreadedExecutor {
    workers: usize,
}

impl ThreadedExecutor {
    /// An executor with `workers` threads.
    ///
    /// # Errors
    ///
    /// [`Error::Range`] when `workers` is zero.
    pub fn new(workers: usize) -> Result<Self> {
        if workers < 1 {
            return Err(Error::Range("workers must be a positive integer".to_owned()));
        }
        Ok(Self { workers })
    }

    /// The number of worker threads.
    #[must_use]
    pub const fn workers(&self) -> usize {
        self.workers
    }
}

type Outcome = (usize, Result<EvaluationRecord>);

fn work_loop(
    jobs: &[Job],
    work: &Work<'_>,
    next: &AtomicUsize,
    failed: &AtomicBool,
) -> Vec<Outcome> {
    let mut done = Vec::new();
    while !failed.load(Ordering::SeqCst) {
        let index = next.fetch_add(1, Ordering::SeqCst);
        let Some(job) = jobs.get(index) else { break };
        let outcome = work(job);
        if outcome.is_err() {
            failed.store(true, Ordering::SeqCst);
        }
        done.push((index, outcome));
    }
    done
}

impl Executor for ThreadedExecutor {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> Result<Vec<EvaluationRecord>> {
        let next = AtomicUsize::new(0);
        let failed = AtomicBool::new(false);
        let count = self.workers.min(jobs.len());
        let mut outcomes: Vec<Outcome> = Vec::with_capacity(jobs.len());
        thread::scope(|scope| {
            let handles: Vec<_> =
                (0..count).map(|_| scope.spawn(|| work_loop(jobs, work, &next, &failed))).collect();
            for handle in handles {
                let done = handle
                    .join()
                    .map_err(|_| Error::Range("a worker thread panicked".to_owned()))?;
                outcomes.extend(done);
            }
            Ok::<(), Error>(())
        })?;
        outcomes.sort_by_key(|(index, _)| *index);
        outcomes.into_iter().map(|(_, outcome)| outcome).collect()
    }
}
