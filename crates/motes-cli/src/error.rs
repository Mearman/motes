//! The errors of the command line and the exit status each one ends the process with.

use std::fmt;

/// Why a command failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CliError {
    /// The arguments are wrong: an unknown model, a malformed or out-of-range value, an impossible combination of flags. The process exits with status 2, as for any other mistake in how the command was written.
    Usage(String),
    /// The arguments were fine but the work failed: a file could not be read, a log is incomplete, the library refused a run. The process exits with status 1.
    Failure(String),
}

impl CliError {
    /// A usage error with a one-line message.
    pub fn usage(message: impl Into<String>) -> Self {
        Self::Usage(message.into())
    }

    /// A failure with a one-line message.
    pub fn failure(message: impl Into<String>) -> Self {
        Self::Failure(message.into())
    }

    /// The same error with more said after its message.
    #[must_use]
    pub fn followed_by(self, more: &str) -> Self {
        match self {
            Self::Usage(message) => Self::Usage(format!("{message}{more}")),
            Self::Failure(message) => Self::Failure(format!("{message}{more}")),
        }
    }

    /// The same error with where it is before its message.
    #[must_use]
    pub fn within(self, place: &str) -> Self {
        match self {
            Self::Usage(message) => Self::Usage(format!("{place}: {message}")),
            Self::Failure(message) => Self::Failure(format!("{place}: {message}")),
        }
    }

    /// The exit status of the process: 2 for a usage error, 1 for a failure.
    #[must_use]
    pub const fn exit_code(&self) -> u8 {
        match self {
            Self::Usage(_) => 2,
            Self::Failure(_) => 1,
        }
    }
}

impl fmt::Display for CliError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (Self::Usage(message) | Self::Failure(message)) = self;
        formatter.write_str(message)
    }
}

impl std::error::Error for CliError {}

impl From<motes::Error> for CliError {
    fn from(error: motes::Error) -> Self {
        Self::Failure(error.to_string())
    }
}

impl From<std::io::Error> for CliError {
    fn from(error: std::io::Error) -> Self {
        Self::Failure(error.to_string())
    }
}

impl From<serde_json::Error> for CliError {
    fn from(error: serde_json::Error) -> Self {
        Self::Failure(error.to_string())
    }
}

/// The result of a command.
pub type Result<T> = core::result::Result<T, CliError>;
