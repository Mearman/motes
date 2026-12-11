//! The `motes` binary.

use std::process::ExitCode;

fn main() -> ExitCode {
    ExitCode::from(motes_cli::main_with(std::env::args_os()))
}
