//! The error type every fallible operation of the crate returns.

use core::fmt;

/// Why an operation was refused. Every variant carries a message naming what was wrong, so the `Display` text is enough to act on.
#[derive(Debug, Clone, PartialEq, Eq)]
#[non_exhaustive]
pub enum Error {
    /// An argument is outside the range the operation accepts (a non-finite angle, a zero bound, a coordinate list of the wrong length).
    InvalidArgument(String),
    /// A world, kind, field or system specification is inconsistent.
    InvalidSpec(String),
    /// No kind has the name.
    UnknownKind(String),
    /// The kind has no field of the name.
    UnknownField {
        /// The kind's name.
        kind: String,
        /// The field's name.
        field: String,
    },
    /// A cell, slot or index lies outside the space or the storage.
    OutOfRange(String),
    /// The operation is not allowed in the current pass or on this kind of mote.
    NotAllowed(String),
    /// The bytes are not a snapshot of this specification.
    Snapshot(String),
    /// A parameter, objective, sample, searcher state or model value is outside what the search or model library accepts (the reference's `RangeError`).
    Range(String),
    /// A tick did more steps of work than [`crate::TICK_WORK_BUDGET`] allows: a rule visited more motes in one tick than the budget, so the tick is refused before it runs the system that would pass it.
    WorkBudget {
        /// The budget that was passed, in steps.
        budget: u64,
    },
    /// A move would take a world's drawing past the [`crate::pen::MAX_STROKES`] strokes it holds, so the move is refused and not made.
    DrawingFull {
        /// The most strokes the drawing holds.
        limit: usize,
    },
    /// A run log replayed into a search was produced by a different search: the record of a candidate and replicate holds other parameter values or another seed.
    LogMismatch {
        /// The id of the candidate whose record differs.
        candidate: u64,
        /// The replicate whose record differs.
        replicate: u32,
    },
}

impl fmt::Display for Error {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidArgument(message)
            | Self::InvalidSpec(message)
            | Self::OutOfRange(message)
            | Self::NotAllowed(message)
            | Self::Snapshot(message)
            | Self::Range(message) => formatter.write_str(message),
            Self::UnknownKind(kind) => write!(formatter, "unknown kind {kind}"),
            Self::UnknownField { kind, field } => write!(formatter, "{kind} has no field {field}"),
            Self::WorkBudget { budget } => {
                write!(formatter, "a tick ran past its work budget of {budget} steps")
            }
            Self::DrawingFull { limit } => {
                write!(formatter, "the drawing already holds the most strokes it can, {limit}")
            }
            Self::LogMismatch { candidate, replicate } => write!(
                formatter,
                "the log does not match this search at candidate {candidate}, replicate {replicate}"
            ),
        }
    }
}

impl std::error::Error for Error {}

/// The result of a fallible operation of this crate.
pub type Result<T> = core::result::Result<T, Error>;
