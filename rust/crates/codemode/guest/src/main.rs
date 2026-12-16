//! The guest's entry point: the [`weldsuite_codemode_guest::Input`] as JSON
//! on stdin, the [`weldsuite_codemode_guest::Output`] as JSON on stdout.

use std::io::{Read, Write};
use std::process::ExitCode;

use weldsuite_codemode_guest::{Input, Output, run};

fn main() -> ExitCode {
    let mut text = String::new();
    let output = match std::io::stdin().read_to_string(&mut text) {
        Ok(_) => match serde_json::from_str::<Input>(&text) {
            Ok(input) => run(input),
            Err(error) => Output::Error {
                message: format!("The sandbox got a malformed request: {error}"),
                logs: Vec::new(),
            },
        },
        Err(error) => Output::Error {
            message: format!("The sandbox couldn't read its request: {error}"),
            logs: Vec::new(),
        },
    };
    let mut stdout = std::io::stdout().lock();
    if serde_json::to_writer(&mut stdout, &output).is_err() || stdout.flush().is_err() {
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}
