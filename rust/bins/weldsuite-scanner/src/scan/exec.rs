//! Running one tool: a fixed program with fixed arguments, a clean
//! environment, its output in files (never in memory), a timeout, and a
//! peak-memory reading where the OS gives one.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use tokio::process::Command;

/// One tool invocation.
pub(crate) struct Cmd {
    pub program: &'static str,
    pub args: Vec<OsString>,
    /// Always a folder the repository did not write (the tools read their
    /// config and ignore files from the working directory).
    pub cwd: PathBuf,
    /// The tool's stdout, when it is the report; stderr goes to `stderr`.
    pub stdout: PathBuf,
    pub stderr: PathBuf,
    pub timeout: Duration,
    /// The folder the tool may use for temporary files.
    pub tmp: PathBuf,
    /// Extra variables on top of the clean environment.
    pub env: Vec<(&'static str, String)>,
}

/// How a tool run ended.
#[derive(Debug)]
pub(crate) struct Ran {
    pub exit_code: Option<i32>,
    pub duration: Duration,
    pub timed_out: bool,
    /// The tool could not be started (missing binary, no files).
    pub spawn_error: Option<String>,
    /// The process's own peak resident set, in bytes (Linux).
    pub peak_rss: Option<u64>,
}

impl Ran {
    pub(crate) fn duration_ms(&self) -> u64 {
        u64::try_from(self.duration.as_millis()).unwrap_or(u64::MAX)
    }

    /// Why the run failed, in words that name no repository content: `None`
    /// when the exit code is one of `ok_codes`.
    pub(crate) fn failure(&self, ok_codes: &[i32]) -> Option<String> {
        if let Some(error) = &self.spawn_error {
            return Some(error.clone());
        }
        if self.timed_out {
            return Some(format!(
                "timed out after {} seconds",
                self.duration.as_secs()
            ));
        }
        match self.exit_code {
            Some(code) if ok_codes.contains(&code) => None,
            Some(code) => Some(format!("exited with code {code}")),
            None => Some("was killed by a signal".to_owned()),
        }
    }
}

/// The environment every tool gets: nothing of the pod's own, so a
/// repository can't steer a tool through variables, and no tool finds a
/// config or a rule source there (`SEMGREP_RULES`, `BETTERLEAKS_CONFIG`,
/// `TRIVY_*` defaults come from the image only where the runner sets them).
fn base_env(tmp: &Path) -> Vec<(&'static str, String)> {
    let path = std::env::var("PATH").unwrap_or_else(|_| "/usr/local/bin:/usr/bin:/bin".to_owned());
    let tmp = tmp.to_string_lossy().into_owned();
    vec![
        ("PATH", path),
        ("HOME", tmp.clone()),
        ("TMPDIR", tmp),
        ("LANG", "C.UTF-8".to_owned()),
        ("TRIVY_SKIP_CHECK_UPDATE", "true".to_owned()),
        ("TRIVY_SKIP_VERSION_CHECK", "true".to_owned()),
        ("TRIVY_DISABLE_TELEMETRY", "true".to_owned()),
        ("SEMGREP_ENABLE_VERSION_CHECK", "0".to_owned()),
        ("SEMGREP_SEND_METRICS", "off".to_owned()),
        ("NO_COLOR", "1".to_owned()),
    ]
}

fn spawn_failed(error: &std::io::Error, started: Instant) -> Ran {
    Ran {
        exit_code: None,
        duration: started.elapsed(),
        timed_out: false,
        spawn_error: Some(format!("could not start: {}", error.kind())),
        peak_rss: None,
    }
}

/// Runs `cmd` to its end or its timeout.
pub(crate) async fn run(cmd: Cmd) -> Ran {
    let started = Instant::now();
    let (out, err) = match (
        std::fs::File::create(&cmd.stdout),
        std::fs::File::create(&cmd.stderr),
    ) {
        (Ok(out), Ok(err)) => (out, err),
        (Err(error), _) | (_, Err(error)) => return spawn_failed(&error, started),
    };
    let mut command = Command::new(cmd.program);
    command
        .args(&cmd.args)
        .current_dir(&cmd.cwd)
        .env_clear()
        .envs(base_env(&cmd.tmp))
        .envs(cmd.env.iter().map(|(k, v)| (*k, v.as_str())))
        .stdin(Stdio::null())
        .stdout(Stdio::from(out))
        .stderr(Stdio::from(err))
        .kill_on_drop(true);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) => return spawn_failed(&error, started),
    };
    let pid = child.id();
    let mut peak: Option<u64> = None;
    let mut poll = tokio::time::interval(Duration::from_millis(200));
    let deadline = tokio::time::sleep(cmd.timeout);
    tokio::pin!(deadline);
    let (exit_code, timed_out) = loop {
        tokio::select! {
            status = child.wait() => break (status.ok().and_then(|s| s.code()), false),
            () = &mut deadline => {
                let _ = child.kill().await;
                break (None, true);
            }
            _ = poll.tick() => {
                if let Some(rss) = pid.and_then(peak_rss) {
                    peak = Some(peak.map_or(rss, |p| p.max(rss)));
                }
            }
        }
    };
    Ran {
        exit_code,
        duration: started.elapsed(),
        timed_out,
        spawn_error: None,
        peak_rss: peak,
    }
}

/// `VmHWM` of a process, in bytes (Linux only).
fn peak_rss(pid: u32) -> Option<u64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    parse_vm_hwm(&status)
}

fn parse_vm_hwm(status: &str) -> Option<u64> {
    let line = status.lines().find(|l| l.starts_with("VmHWM:"))?;
    let kib: u64 = line.split_whitespace().nth(1)?.parse().ok()?;
    kib.checked_mul(1024)
}

/// The size of a tool's stderr, for the operator's logs. Never its text:
/// a parse error quotes the line it failed on, and that line is the
/// repository's code.
pub(crate) fn log_size(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |meta| meta.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_peak_from_proc_status() {
        let status = "Name:\tx\nVmPeak:\t  900 kB\nVmHWM:\t  2048 kB\nVmRSS:\t 1000 kB\n";
        assert_eq!(parse_vm_hwm(status), Some(2048 * 1024));
        assert_eq!(parse_vm_hwm("Name:\tx\n"), None);
    }

    #[test]
    fn failures_name_no_repository_content() {
        let ran = |code: Option<i32>, timed_out: bool| Ran {
            exit_code: code,
            duration: Duration::from_secs(7),
            timed_out,
            spawn_error: None,
            peak_rss: None,
        };
        assert_eq!(ran(Some(0), false).failure(&[0, 1]), None);
        assert_eq!(ran(Some(1), false).failure(&[0, 1]), None);
        assert_eq!(
            ran(Some(2), false).failure(&[0, 1]).as_deref(),
            Some("exited with code 2")
        );
        assert_eq!(
            ran(None, true).failure(&[0]).as_deref(),
            Some("timed out after 7 seconds")
        );
        assert_eq!(
            ran(None, false).failure(&[0]).as_deref(),
            Some("was killed by a signal")
        );
    }

    #[tokio::test]
    async fn a_missing_tool_is_a_failed_step_not_a_panic() {
        let dir = std::env::temp_dir().join(format!("scanner-exec-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("dir");
        let ran = run(Cmd {
            program: "weldsuite-no-such-tool",
            args: vec![],
            cwd: dir.clone(),
            stdout: dir.join("out"),
            stderr: dir.join("err"),
            timeout: Duration::from_secs(5),
            tmp: dir.clone(),
            env: vec![],
        })
        .await;
        assert!(ran.spawn_error.is_some());
        assert!(ran.failure(&[0]).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
