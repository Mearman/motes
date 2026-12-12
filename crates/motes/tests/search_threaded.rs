//! The threaded executor returns what the sequential one does, in the order of the jobs, whatever the number of workers and the order the work finishes in.

use motes::search::objective::{Direction, ObjectiveSpec};
use motes::search::parameter::{Candidate, ParameterSpace, ParameterSpec, Values};
use motes::search::run::{
    EvaluationRecord, Executor, Job, Metrics, SearchOptions, SequentialExecutor, run_search,
};
use motes::search::searchers::random::RandomSearcher;
use motes::search::threaded::ThreadedExecutor;
use motes::{Error, Result};
use std::sync::Arc;
use std::time::Duration;

type TestResult = core::result::Result<(), Box<dyn std::error::Error>>;

fn jobs(count: u64) -> core::result::Result<Vec<Job>, Box<dyn std::error::Error>> {
    (0..count)
        .map(|id| -> core::result::Result<Job, Box<dyn std::error::Error>> {
            Ok(Job {
                candidate: Candidate {
                    id,
                    values: Values::new().with("x", f64::from(u32::try_from(id)?)),
                },
                replicate: 0,
            })
        })
        .collect()
}

fn record(job: &Job) -> EvaluationRecord {
    EvaluationRecord {
        candidate: job.candidate.clone(),
        replicate: job.replicate,
        seed: 0,
        metrics: Metrics::new(),
    }
}

#[test]
fn results_follow_the_order_of_the_jobs_even_when_later_jobs_finish_first() -> TestResult {
    let all = jobs(24)?;
    // The earlier a job, the longer it takes, so the workers finish in the reverse of the job order.
    let work = |job: &Job| -> Result<EvaluationRecord> {
        std::thread::sleep(Duration::from_millis(24 - job.candidate.id));
        Ok(record(job))
    };
    let expected = SequentialExecutor.map(&all, &work)?;
    for workers in [1, 2, 5, 24, 100] {
        assert_eq!(
            ThreadedExecutor::new(workers)?.map(&all, &work)?,
            expected,
            "{workers} workers"
        );
    }
    Ok(())
}

#[test]
fn the_error_of_the_earliest_failing_job_is_returned() -> TestResult {
    let all = jobs(40)?;
    let work = |job: &Job| -> Result<EvaluationRecord> {
        if job.candidate.id >= 7 {
            std::thread::sleep(Duration::from_millis(40 - job.candidate.id));
            return Err(Error::Range(format!("job {} failed", job.candidate.id)));
        }
        Ok(record(job))
    };
    for workers in [1, 3, 16] {
        let outcome = ThreadedExecutor::new(workers)?.map(&all, &work);
        assert_eq!(outcome, Err(Error::Range("job 7 failed".to_owned())), "{workers} workers");
    }
    Ok(())
}

#[test]
fn a_panicking_worker_is_reported_as_an_error() -> TestResult {
    let work = |job: &Job| -> Result<EvaluationRecord> {
        assert_ne!(job.candidate.id, 3, "a deliberate panic");
        Ok(record(job))
    };
    assert!(ThreadedExecutor::new(2)?.map(&jobs(6)?, &work).is_err());
    Ok(())
}

#[test]
fn no_workers_is_refused_and_no_jobs_give_no_results() -> TestResult {
    assert!(ThreadedExecutor::new(0).is_err());
    assert_eq!(ThreadedExecutor::new(3)?.workers(), 3);
    assert_eq!(ThreadedExecutor::new(3)?.map(&[], &|job: &Job| Ok(record(job)))?.len(), 0);
    Ok(())
}

#[test]
fn a_search_has_the_same_log_on_any_number_of_workers() -> TestResult {
    let build = |executor: Arc<dyn Executor>| {
        SearchOptions::new(
            ParameterSpace::new().with("x", ParameterSpec::real(-1.0, 1.0)),
            vec![ObjectiveSpec::new("square", Direction::Minimise)],
            Arc::new(|context| Ok(Box::new(RandomSearcher::new(context.clone())?))),
            Arc::new(|values, seed| {
                let x = values.number("x")?;
                Ok(Metrics::from([("square".to_owned(), (x - 0.5).abs() + f64::from(seed % 7))]))
            }),
            60,
            3,
            5,
        )
        .with_executor(executor)
    };
    let sequential = run_search(&build(Arc::new(SequentialExecutor)))?;
    for workers in [2, 7] {
        assert_eq!(run_search(&build(Arc::new(ThreadedExecutor::new(workers)?)))?, sequential);
    }
    Ok(())
}
