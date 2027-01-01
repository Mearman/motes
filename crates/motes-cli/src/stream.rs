//! Keeping the runs of a search or an analysis as they finish: every record goes to a thread that writes it, so a command that is stopped has kept what it did, and one whose output cannot be written stops at the next run.

use crate::error::{CliError, Result};
use crate::log::{Csv, Row};
use crate::output::{self, Growing, Renamed};
use crate::shard::{Shard, record_index};
use motes::Error;
use motes::model::link::RunLinks;
use motes::search::run::{EvaluationRecord, Executor, Job, Work};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, Instant};

/// Runs jobs through another executor and sends each record on as its run finishes.
struct Recording {
    inner: Arc<dyn Executor>,
    records: Sender<EvaluationRecord>,
}

impl Executor for Recording {
    fn map(&self, jobs: &[Job], work: &Work<'_>) -> motes::Result<Vec<EvaluationRecord>> {
        self.inner.map(jobs, &|job: &Job| {
            let record = work(job)?;
            // Nobody receives once a record could not be kept, and that is the error `recorded` returns.
            self.records
                .send(record.clone())
                .map_err(|_| Error::NotAllowed("the records are no longer kept".to_owned()))?;
            Ok(record)
        })
    }
}

/// Runs `work` with an executor that performs its jobs through `inner` and gives `keep` each record as its run finishes.
///
/// `keep` runs on a thread of its own, one record at a time. The records come in the order the runs finish. `work` must let go of the executor when it returns.
///
/// # Errors
///
/// The error of `keep`, which also stops `work` at the next run; otherwise that of `work`.
pub fn recorded<T>(
    inner: Arc<dyn Executor>,
    work: impl FnOnce(Arc<dyn Executor>) -> Result<T>,
    mut keep: impl FnMut(EvaluationRecord) -> Result<()> + Send,
) -> Result<T> {
    let (records, finished) = channel();
    std::thread::scope(|scope| {
        let keeping = scope.spawn(move || finished.into_iter().try_for_each(&mut keep));
        let outcome = work(Arc::new(Recording { inner, records }));
        keeping
            .join()
            .map_err(|_| CliError::failure("the thread that keeps the runs panicked"))??;
        outcome
    })
}

/// How long a count of runs stands before it is drawn again.
const REDRAW: Duration = Duration::from_millis(100);

/// A line that counts the runs of a command as they finish, drawn over itself on a terminal.
pub struct Progress<W> {
    out: Option<W>,
    total: u64,
    done: u64,
    drawn: Option<Instant>,
    /// The characters on the line.
    width: usize,
}

impl<W: Write> Progress<W> {
    /// A count of up to `total` runs drawn on `out`, or one nobody sees.
    pub const fn new(out: Option<W>, total: u64) -> Self {
        Self { out, total, done: 0, drawn: None, width: 0 }
    }

    /// Counts a run.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] when the line cannot be drawn.
    pub fn step(&mut self) -> Result<()> {
        self.done += 1;
        let Some(out) = &mut self.out else { return Ok(()) };
        if self.drawn.is_some_and(|drawn| drawn.elapsed() < REDRAW) {
            return Ok(());
        }
        let line = format!("{} of up to {} runs", self.done, self.total);
        write!(out, "\r{line}")?;
        out.flush()?;
        self.width = line.len();
        self.drawn = Some(Instant::now());
        Ok(())
    }

    /// Wipes the line, so what is written next starts on a clean one.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] when the line cannot be drawn.
    pub fn clear(&mut self) -> Result<()> {
        if let Some(out) = self.out.as_mut().filter(|_| self.width > 0) {
            write!(out, "\r{}\r", " ".repeat(self.width))?;
            out.flush()?;
            self.width = 0;
        }
        Ok(())
    }
}

/// Says on standard error that a growing file took another name, on a line clear of the count of runs.
fn say<W: Write>(progress: &mut Progress<W>, renamed: Option<Renamed>) -> Result<()> {
    let Some(renamed) = renamed else { return Ok(()) };
    progress.clear()?;
    writeln!(std::io::stderr().lock(), "{renamed}")?;
    Ok(())
}

/// Writes the log of a search as its runs finish: each row once every row before it is written, so the log is a prefix of the whole one at every moment, whatever order the runs finish in.
pub struct LogWriter<'a, W> {
    links: RunLinks<'a>,
    replicates: u32,
    shard: Shard,
    /// The index of the next row.
    next: u64,
    /// The records of the shard that finished before one that comes earlier in the log.
    waiting: BTreeMap<u64, EvaluationRecord>,
    written: u64,
    out: Option<Growing>,
    csv: Option<(Growing, Csv)>,
    progress: Progress<W>,
}

impl<'a, W: Write> LogWriter<'a, W> {
    /// Opens the files of a log: `out`, or standard output when there is none, and `csv` when it is asked for.
    ///
    /// # Errors
    ///
    /// As [`Growing::create`].
    pub fn open(
        links: RunLinks<'a>,
        replicates: u32,
        shard: Shard,
        [out, csv]: [Option<&PathBuf>; 2],
        force: bool,
        progress: Progress<W>,
    ) -> Result<Self> {
        let create = |path: &PathBuf| Growing::create(path, force);
        let out = out.map(create).transpose()?;
        let csv = csv.map(create).transpose()?.map(|file| (file, Csv::default()));
        // A command that is stopped says nothing more, so where its rows go is said before it starts.
        for (at, target) in [out.as_ref(), csv.as_ref().map(|(file, _)| file)]
            .into_iter()
            .flatten()
            .filter_map(Growing::growing)
        {
            writeln!(
                std::io::stderr().lock(),
                "motes: rows go to {}, which becomes {} when the search is done",
                at.display(),
                target.display()
            )?;
        }
        Ok(Self {
            links,
            replicates,
            shard,
            next: shard.position,
            waiting: BTreeMap::new(),
            written: 0,
            out,
            csv,
            progress,
        })
    }

    /// Takes the record of a finished run and writes the rows it completes. A record of another shard counts as a run and is not written.
    ///
    /// # Errors
    ///
    /// [`CliError::Failure`] when a row cannot be written.
    pub fn keep(&mut self, record: EvaluationRecord) -> Result<()> {
        let index = record_index(record.candidate.id, record.replicate, self.replicates);
        if self.shard.owns(index) {
            self.waiting.insert(index, record);
        }
        while let Some(record) = self.waiting.remove(&self.next) {
            let row = Row::of(record, self.replicates, &mut self.links)?;
            if let Some((file, csv)) = &mut self.csv {
                let renamed = file.write(&csv.add(&row)?)?;
                say(&mut self.progress, renamed)?;
            }
            let line = format!("{}\n", serde_json::to_string(&row)?);
            match &mut self.out {
                Some(file) => {
                    let renamed = file.write(&line)?;
                    say(&mut self.progress, renamed)?;
                }
                None => output::text(&line)?,
            }
            self.written += 1;
            self.next += self.shard.count;
        }
        self.progress.step()
    }

    /// Ends the log with how the search went: the files of one that finished take their places, and the rows of one that failed stay where the error then says they are.
    ///
    /// # Errors
    ///
    /// The search's own, and [`CliError::Failure`] when a file cannot be put in its place or removed.
    pub fn close(mut self, outcome: Result<()>) -> Result<()> {
        self.progress.clear()?;
        let csv = self.csv.map(|(file, _)| file);
        let Err(error) = outcome else {
            return csv.into_iter().chain(self.out).try_for_each(Growing::finish);
        };
        csv.map(Growing::stop).transpose()?;
        let Some(path) = self.out.map(Growing::stop).transpose()?.flatten() else {
            return Err(error);
        };
        let path = path.display();
        let runs = match self.written {
            1 => "1 run".to_owned(),
            runs => format!("{runs} runs"),
        };
        Err(error.followed_by(&format!(
            "; {path} holds the {runs} that finished, and --resume {path} carries on from them"
        )))
    }
}
