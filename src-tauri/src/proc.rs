//! Runs a helper program without a console window and with a time limit (kills it when the limit passes).
use std::io::Read;
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

pub fn run_limited(mut c: Command, limit: Duration) -> Result<Output, String> {
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // CREATE_NO_WINDOW
    let mut child = c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    // Readers report through a channel so a grandchild holding the pipes open cannot block us after the child exits.
    let drain = |mut r: Box<dyn Read + Send>| { let (tx, rx) = mpsc::channel(); std::thread::spawn(move || { let mut v = Vec::new(); let _ = r.read_to_end(&mut v); let _ = tx.send(v); }); rx };
    let (out, err) = (drain(Box::new(child.stdout.take().unwrap())), drain(Box::new(child.stderr.take().unwrap())));
    let end = Instant::now() + limit;
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? { break s; }
        if Instant::now() >= end { let _ = child.kill(); let _ = child.wait(); return Err("El programa tardó demasiado y se detuvo".into()); }
        std::thread::sleep(Duration::from_millis(100));
    };
    let grace = Duration::from_secs(2);
    Ok(Output { status, stdout: out.recv_timeout(grace).unwrap_or_default(), stderr: err.recv_timeout(grace).unwrap_or_default() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kills_a_program_that_runs_too_long() {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-Command", "Start-Sleep -Seconds 30"]);
        assert!(run_limited(c, Duration::from_millis(500)).is_err());
    }

    #[test]
    fn returns_stdout() {
        let mut c = Command::new("powershell");
        c.args(["-NoProfile", "-Command", "Write-Output hola"]);
        assert_eq!(String::from_utf8_lossy(&run_limited(c, Duration::from_secs(20)).unwrap().stdout).trim(), "hola");
    }
}
