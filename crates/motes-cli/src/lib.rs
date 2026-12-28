//! # motes-cli
//!
//! The command line of motes: it runs the library's shipped scenario models and its search and sensitivity algorithms, deterministically and shardable. The binary is `motes`; this library holds what it is made of so the pieces can be tested, and is not a stable interface.
//!
//! See [`args::Cli`] for the commands and [`execute`] for what each does.

pub mod analyse;
pub mod args;
pub mod check;
pub mod error;
pub mod log;
pub mod models;
pub mod output;
pub mod params;
pub mod run;
pub mod search;
pub mod shard;
pub mod stream;

/// The share-link encoder, which lives in the core crate so the WebAssembly and Python packages call the same code.
pub use motes::model::link;

use args::{AnalyseMergeArgs, Cli, Command, HelpArgs, MergeArgs, ModelsCommand};
use clap::CommandFactory;
use error::Result;
use std::ffi::OsString;

/// Runs a parsed command.
///
/// # Errors
///
/// [`error::CliError::Usage`] for arguments that cannot be acted on and [`error::CliError::Failure`] for work that fails.
pub fn execute(command: &Command) -> Result<()> {
    match command {
        Command::Models { command: ModelsCommand::List { json } } => models::list(*json),
        Command::Models { command: ModelsCommand::Show { id, json } } => models::show(id, *json),
        Command::Models { command: ModelsCommand::Help(help) } => print_help(&["models"], help),
        Command::Help(help) => print_help(&[], help),
        Command::Run(args) => run::run(args),
        Command::Search(args) => search::search(args),
        Command::Analyse(args) => analyse::analyse(args),
        Command::Check(args) => check::check(args),
        Command::Link(args) => {
            let model = params::lookup_model(&args.model.model)?;
            let chosen = params::chosen_values(&model, &args.model.param)?;
            let values = motes::model::resolve_values(&model, &chosen)?;
            let link =
                link::model_link(&model, &values, args.seed, args.tick, args.base_url.as_deref())?;
            output::line(&link)
        }
        Command::Digest(args) => run::digest(args),
    }
}

/// Prints the help of the command named by `under` followed by the topic: `motes help run` and `motes models help show`.
///
/// # Errors
///
/// [`error::CliError::Usage`] when a word names no command.
fn print_help(under: &[&str], help: &HelpArgs) -> Result<()> {
    let mut root = Cli::command();
    root.build();
    let mut command = &mut root;
    for word in under.iter().copied().chain(help.topic.iter().map(String::as_str)) {
        command = command
            .find_subcommand_mut(word)
            .ok_or_else(|| error::CliError::usage(format!("no command named `{word}`")))?;
    }
    command.print_help().map_err(|source| error::CliError::failure(source.to_string()))
}

/// Merges shard logs: `motes search merge`.
///
/// # Errors
///
/// As [`search::merge`].
pub fn execute_merge(args: &MergeArgs) -> Result<()> {
    search::merge(args)
}

/// Merges the shard logs of an analysis: `motes analyse merge`.
///
/// # Errors
///
/// As [`analyse::merge`].
pub fn execute_analyse_merge(args: &AnalyseMergeArgs) -> Result<()> {
    analyse::merge(args)
}

/// Parses the arguments, runs the command and returns the exit status: 0 on success, 1 for a failure, 2 for a usage mistake.
#[must_use]
pub fn main_with(arguments: impl IntoIterator<Item = OsString>) -> u8 {
    use clap::Parser;
    let arguments: Vec<OsString> = arguments.into_iter().collect();
    let is_merge_of = |command: &str| matches!(arguments.get(1..3), Some([first, second]) if first == command && second == "merge");
    let rest = || arguments.iter().skip(3).cloned();
    let outcome = if is_merge_of("search") {
        let merge_arguments = std::iter::once(OsString::from("motes search merge")).chain(rest());
        MergeArgs::try_parse_from(merge_arguments).map(Invocation::Merge)
    } else if is_merge_of("analyse") {
        let merge_arguments = std::iter::once(OsString::from("motes analyse merge")).chain(rest());
        AnalyseMergeArgs::try_parse_from(merge_arguments).map(Invocation::AnalyseMerge)
    } else {
        Cli::try_parse_from(&arguments).map(|cli| Invocation::Command(Box::new(cli)))
    };
    let invocation = match outcome {
        Ok(invocation) => invocation,
        Err(error) => {
            // An exit code beyond a byte is reported as the usage failure code.
            let code_found = u8::try_from(error.exit_code()).ok();
            let code = code_found.unwrap_or(2);
            let rendered = error.render().to_string();
            // Every error of this command starts the same way, so clap's own word for one gives way; help, which clap also returns here, starts with neither.
            if let Some(mistake) = rendered.strip_prefix("error: ") {
                eprint!("motes: {mistake}");
            } else {
                // Printing can only fail when the stream is closed, which leaves nothing to report to.
                let _ = error.print();
            }
            return code;
        }
    };
    let result = match &invocation {
        Invocation::Command(cli) => execute(&cli.command),
        Invocation::Merge(args) => execute_merge(args),
        Invocation::AnalyseMerge(args) => execute_analyse_merge(args),
    };
    match result {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("motes: {error}");
            error.exit_code()
        }
    }
}

enum Invocation {
    Command(Box<Cli>),
    Merge(MergeArgs),
    AnalyseMerge(AnalyseMergeArgs),
}
