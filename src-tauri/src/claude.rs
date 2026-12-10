// Claude through the Claude Code program on this computer.
//
// Claude Code is signed in to the user's Claude account, so this uses their
// Claude plan (Pro or Max) instead of a pay-per-use API key. Tutor runs
// `claude` once per request and reads its answer line by line:
//
//   - no tools: it can only write text, never read files or run commands
//   - none of the user's own Claude Code settings, hooks, plugins, MCP
//     servers or CLAUDE.md files
//   - nothing saved as a Claude Code session; the conversation lives in Tutor
//   - an empty working folder of Tutor's own
//
// The frontend builds the system prompt and the prompt (src/llm/claudeCode.ts).
// Only the model name comes from settings, and it is checked before use. The
// system prompt holds the note, so it goes in through a file and the prompt
// through stdin: other programs can read command lines, and Windows limits
// their length.

use std::{
    collections::HashMap,
    ffi::OsString,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::oneshot,
};

/// Longest a single answer may take before Tutor gives up on it.
const MAX_RUN: Duration = Duration::from_secs(10 * 60);
const VERSION_TIMEOUT: Duration = Duration::from_secs(8);
/// How long to wait for `claude` to exit, and for the rest of its errors, once its output has ended.
const EXIT_WAIT: Duration = Duration::from_secs(10);
const MAX_SYSTEM_BYTES: usize = 2 * 1024 * 1024;
const MAX_PROMPT_BYTES: usize = 4 * 1024 * 1024;
const STDERR_TAIL: usize = 2_000;

const NOT_FOUND: &str =
    "Claude Code is not installed on this computer, or Tutor cannot find it. Install it, sign in once in a terminal, then try again.";

/// Cancel switches for the answers being written right now, by request id.
#[derive(Default)]
pub struct ClaudeRuns {
    cancels: Mutex<HashMap<String, oneshot::Sender<()>>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaudeStatus {
    found: bool,
    path: String,
    /// e.g. "2.1.302"; empty when the program did not say
    version: String,
}

#[derive(Deserialize)]
pub struct ClaudeRequest {
    model: String,
    system: String,
    prompt: String,
}

/// What the frontend receives, in order: every line `claude` prints, then how it ended.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ClaudeEvent {
    Line { line: String },
    #[serde(rename_all = "camelCase")]
    Exit { code: Option<i32>, stderr: String, cancelled: bool },
}

// ---------- finding the program ----------

fn exe_name() -> &'static str {
    if cfg!(windows) {
        "claude.exe"
    } else {
        "claude"
    }
}

/// Where Claude Code may be. An app opened from the Dock or the Start menu does
/// not get the PATH a terminal has, so the usual install folders are checked too.
fn candidates(home: Option<PathBuf>) -> Vec<PathBuf> {
    let exe = exe_name();
    // only absolute folders: an empty or relative PATH entry would mean the current folder
    let mut list: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).filter(|dir| dir.is_absolute()).map(|dir| dir.join(exe)).collect())
        .unwrap_or_default();
    if let Some(home) = home {
        // the native installer, the older local install, npm and bun global folders
        for dir in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".volta/bin"] {
            list.push(home.join(dir).join(exe));
        }
    }
    #[cfg(not(windows))]
    {
        list.push(PathBuf::from("/opt/homebrew/bin/claude"));
        list.push(PathBuf::from("/usr/local/bin/claude"));
    }
    #[cfg(windows)]
    {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            list.push(PathBuf::from(local).join("Microsoft\\WinGet\\Links\\claude.exe"));
        }
    }
    list
}

fn find_claude(home: Option<PathBuf>) -> Option<PathBuf> {
    candidates(home).into_iter().find(|path| path.is_file())
}

/// PATH for the child: its own folder first (an npm install also needs `node`), then the usual ones.
fn child_path(claude: &Path) -> OsString {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(dir) = claude.parent() {
        dirs.push(dir.to_path_buf());
    }
    #[cfg(not(windows))]
    {
        dirs.push(PathBuf::from("/opt/homebrew/bin"));
        dirs.push(PathBuf::from("/usr/local/bin"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    std::env::join_paths(dirs).unwrap_or_default()
}

fn command_for(claude: &Path) -> Command {
    let mut command = Command::new(claude);
    command.env("PATH", child_path(claude));
    // Use the Claude account Claude Code is signed in to: no API key, other
    // server or model that happens to be in the environment (a terminal can
    // have them; the Dock does not), and none of the settings inherited when
    // Tutor itself was started from inside Claude Code. Proxy settings stay.
    for (key, _) in std::env::vars_os() {
        let key_text = key.to_string_lossy();
        if key_text == "CLAUDECODE" || key_text.starts_with("CLAUDE_CODE_") || key_text.starts_with("ANTHROPIC_") {
            command.env_remove(&key);
        }
    }
    // the user's CLAUDE.md files are about their own projects, not about studying
    command.env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1");
    #[cfg(windows)]
    {
        // CREATE_NO_WINDOW: no console window flashing up
        command.creation_flags(0x0800_0000);
    }
    command
}

// ---------- commands ----------

/// Is Claude Code installed, where, and which version. Does not check that it is signed in.
#[tauri::command]
pub async fn claude_code_status(app: AppHandle) -> ClaudeStatus {
    let Some(claude) = find_claude(app.path().home_dir().ok()) else {
        return ClaudeStatus { found: false, path: String::new(), version: String::new() };
    };
    let mut command = command_for(&claude);
    command.arg("--version").stdin(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    let version = match tokio::time::timeout(VERSION_TIMEOUT, command.output()).await {
        Ok(Ok(output)) => String::from_utf8_lossy(&output.stdout)
            .split_whitespace()
            .next()
            .unwrap_or_default()
            .to_string(),
        _ => String::new(),
    };
    ClaudeStatus { found: true, path: claude.display().to_string(), version }
}

/// Model names Claude Code accepts: an alias ("sonnet") or a full id ("claude-sonnet-4-5", "opus[1m]").
fn valid_model(model: &str) -> bool {
    !model.is_empty()
        && model.len() <= 64
        && !model.starts_with('-')
        && model.chars().all(|c| c.is_ascii_alphanumeric() || "._-[]".contains(c))
}

/// How a run of `claude` ended.
struct RunEnd {
    code: Option<i32>,
    stderr: String,
    cancelled: bool,
}

/// Ask Claude once. Every line `claude` prints goes to `on_event`, then one Exit
/// event; the command returns after that. Errors are only for runs that could not start.
#[tauri::command]
pub async fn claude_code_run(
    app: AppHandle,
    runs: State<'_, ClaudeRuns>,
    id: String,
    request: ClaudeRequest,
    on_event: Channel<ClaudeEvent>,
) -> Result<(), String> {
    check_request(&request)?;
    // registered before anything slow, so a Stop right after asking is not missed
    let (cancel, cancelled) = oneshot::channel();
    runs.cancels.lock().map_err(|e| e.to_string())?.insert(id.clone(), cancel);
    let end: Result<RunEnd, String> = async {
        let claude = find_claude(app.path().home_dir().ok()).ok_or(NOT_FOUND)?;
        let workdir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("claude-chat");
        run_claude(&claude, &workdir, request, |line| on_event.send(ClaudeEvent::Line { line }).is_ok(), cancelled).await
    }
    .await;
    if let Ok(mut cancels) = runs.cancels.lock() {
        cancels.remove(&id);
    }
    let end = end?;
    let _ = on_event.send(ClaudeEvent::Exit { code: end.code, stderr: end.stderr, cancelled: end.cancelled });
    Ok(())
}

fn check_request(request: &ClaudeRequest) -> Result<(), String> {
    if !valid_model(&request.model) {
        return Err(format!("\"{}\" is not a Claude Code model name.", request.model));
    }
    if request.system.len() > MAX_SYSTEM_BYTES {
        return Err("The instructions for Claude are too long.".into());
    }
    if request.prompt.len() > MAX_PROMPT_BYTES {
        return Err("The message is too long for Claude Code.".into());
    }
    Ok(())
}

/// The system prompt of one run, written to a file that is deleted when the run ends.
struct SystemPromptFile(PathBuf);

impl SystemPromptFile {
    fn write(workdir: &Path, text: &str) -> Result<Self, String> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let name = format!("system-{}-{}.txt", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
        let path = workdir.join(name);
        std::fs::write(&path, text).map_err(|e| format!("Claude Code could not be given the note: {e}"))?;
        Ok(Self(path))
    }
}

impl Drop for SystemPromptFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Run `claude` once with no tools and none of the user's settings, hand each
/// line it prints to `on_line` (which returns false to stop listening), and
/// stop it early when `cancelled` fires, nobody listens any more, or it runs too long.
async fn run_claude(
    claude: &Path,
    workdir: &Path,
    request: ClaudeRequest,
    mut on_line: impl FnMut(String) -> bool,
    cancelled: oneshot::Receiver<()>,
) -> Result<RunEnd, String> {
    std::fs::create_dir_all(workdir).map_err(|e| e.to_string())?;
    let system = SystemPromptFile::write(workdir, &request.system)?;
    let mut command = command_for(claude);
    command
        .args(["--print", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
        .arg("--model")
        .arg(&request.model)
        .arg("--system-prompt-file")
        .arg(&system.0)
        .args(["--tools", ""])
        .args(["--setting-sources", ""])
        .args(["--strict-mcp-config", "--mcp-config", r#"{"mcpServers":{}}"#])
        .args(["--disable-slash-commands", "--no-session-persistence"])
        .current_dir(workdir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(|e| format!("Claude Code could not be started: {e}"))?;

    // The prompt goes in on stdin: it can be long, and other programs can read command lines.
    if let Some(mut stdin) = child.stdin.take() {
        let prompt = request.prompt;
        tauri::async_runtime::spawn(async move {
            let _ = stdin.write_all(prompt.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }
    let stderr_task = child.stderr.take().map(|mut stderr| {
        tauri::async_runtime::spawn(async move {
            let mut bytes = Vec::new();
            let _ = stderr.read_to_end(&mut bytes).await;
            let text = String::from_utf8_lossy(&bytes).into_owned();
            let mut start = text.len().saturating_sub(STDERR_TAIL);
            while !text.is_char_boundary(start) {
                start += 1;
            }
            text[start..].to_string()
        })
    });

    let stdout = child.stdout.take().ok_or("Claude Code gave no output.")?;
    let mut lines = BufReader::new(stdout).lines();
    // true when the page that asked has gone away: then nobody reads the rest
    let reading = async {
        while let Ok(Some(line)) = lines.next_line().await {
            if !on_line(line) {
                return true;
            }
        }
        false
    };
    let (stopped, timed_out) = tokio::select! {
        gone = reading => (gone, false),
        Ok(()) = cancelled => (true, false),
        _ = tokio::time::sleep(MAX_RUN) => (true, true),
    };
    if stopped {
        let _ = child.kill().await;
    }
    let waited = tokio::time::timeout(EXIT_WAIT, child.wait()).await;
    let code = match waited {
        Ok(status) => status.ok().and_then(|status| status.code()),
        Err(_) => {
            // its output ended but it did not exit
            let _ = child.kill().await;
            None
        }
    };
    let mut stderr = match stderr_task {
        Some(task) => tokio::time::timeout(EXIT_WAIT, task).await.ok().and_then(Result::ok).unwrap_or_default(),
        None => String::new(),
    };
    drop(system);
    if timed_out {
        stderr = "Claude took longer than ten minutes and was stopped.".into();
    }
    Ok(RunEnd { code, stderr, cancelled: stopped && !timed_out })
}

/// Stop an answer that is being written. Unknown ids are ignored (it already finished).
#[tauri::command]
pub fn claude_code_cancel(runs: State<'_, ClaudeRuns>, id: String) {
    let cancel = runs.cancels.lock().ok().and_then(|mut cancels| cancels.remove(&id));
    if let Some(cancel) = cancel {
        let _ = cancel.send(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_model_names_and_rejects_anything_else() {
        for ok in ["sonnet", "opus", "haiku", "claude-sonnet-4-5", "opus[1m]", "claude-3.5-haiku"] {
            assert!(valid_model(ok), "{ok}");
        }
        for bad in ["", "--dangerously-skip-permissions", "sonnet; rm -rf /", "a b", &"x".repeat(65)] {
            assert!(!valid_model(bad), "{bad}");
        }
    }

    /// A stand-in for `claude`: a shell script in a fresh folder of its own.
    #[cfg(unix)]
    fn fake_claude(name: &str, script: &str) -> (PathBuf, PathBuf) {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("tutor-fake-claude-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join("claude");
        std::fs::write(&program, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        (program, dir.join("work"))
    }

    #[cfg(unix)]
    fn leftover_prompt_files(workdir: &Path) -> usize {
        std::fs::read_dir(workdir)
            .map(|entries| entries.filter_map(Result::ok).filter(|e| e.file_name().to_string_lossy().starts_with("system-")).count())
            .unwrap_or(0)
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_long_system_prompt_goes_in_through_a_file_that_is_deleted_afterwards() {
        // prints the file given after --system-prompt-file, then what came in on stdin
        let (claude, workdir) = fake_claude(
            "file",
            r#"while [ "$#" -gt 0 ]; do [ "$1" = "--system-prompt-file" ] && wc -c < "$2" | tr -d ' '; shift; done; cat"#,
        );
        let system = "n".repeat(100_000);
        let mut lines = Vec::new();
        let (_cancel, cancelled) = oneshot::channel();
        let end = run_claude(
            &claude,
            &workdir,
            ClaudeRequest { model: "haiku".into(), system, prompt: "the question".into() },
            |line| {
                lines.push(line);
                true
            },
            cancelled,
        )
        .await
        .unwrap();
        assert_eq!(lines, ["100000", "the question"]);
        assert_eq!(end.code, Some(0));
        assert!(!end.cancelled);
        assert_eq!(leftover_prompt_files(&workdir), 0);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn stops_claude_when_nobody_listens_any_more() {
        // writes without end: with nobody reading, it would block on a full pipe forever
        let (claude, workdir) = fake_claude("endless", "while :; do echo 'a line of output'; done");
        let started = std::time::Instant::now();
        let (_cancel, cancelled) = oneshot::channel();
        let mut heard = 0;
        let end = run_claude(
            &claude,
            &workdir,
            request("anything"),
            |_line| {
                heard += 1;
                heard < 3
            },
            cancelled,
        )
        .await
        .unwrap();
        assert!(end.cancelled);
        assert!(started.elapsed() < Duration::from_secs(5), "took {:?}", started.elapsed());
        assert_eq!(leftover_prompt_files(&workdir), 0);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn stop_ends_a_run_that_is_still_writing() {
        let (claude, workdir) = fake_claude("stop", "while :; do echo 'a line of output'; sleep 0.01; done");
        let (cancel, cancelled) = oneshot::channel();
        let mut cancel = Some(cancel);
        let end = run_claude(
            &claude,
            &workdir,
            request("anything"),
            |_line| {
                if let Some(cancel) = cancel.take() {
                    let _ = cancel.send(());
                }
                true
            },
            cancelled,
        )
        .await
        .unwrap();
        assert!(end.cancelled);
        assert_eq!(leftover_prompt_files(&workdir), 0);
    }

    #[test]
    fn checks_requests_before_running_anything() {
        let long = ClaudeRequest { model: "sonnet".into(), system: "x".repeat(MAX_SYSTEM_BYTES + 1), prompt: String::new() };
        assert!(check_request(&long).is_err());
        let flag = ClaudeRequest { model: "--help".into(), system: String::new(), prompt: String::new() };
        assert!(check_request(&flag).is_err());
        let fine = ClaudeRequest { model: "sonnet".into(), system: "x".repeat(60_000), prompt: "hi".into() };
        assert!(check_request(&fine).is_ok());
    }

    fn installed_claude() -> PathBuf {
        let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
        find_claude(home).expect("Claude Code is not installed")
    }

    fn request(prompt: &str) -> ClaudeRequest {
        ClaudeRequest {
            model: "haiku".into(),
            system: "Reply with only the word the user asks for, nothing else.".into(),
            prompt: prompt.into(),
        }
    }

    // These two run the real Claude Code, signed in, and use a little of the plan:
    //   cargo test --lib claude -- --ignored
    #[tokio::test]
    #[ignore = "runs the real Claude Code"]
    async fn the_real_claude_code_answers_through_the_same_flags_tutor_uses() {
        let workdir = std::env::temp_dir().join("tutor-claude-test");
        let (_keep, cancelled) = oneshot::channel();
        let mut lines = Vec::new();
        let end = run_claude(&installed_claude(), &workdir, request("Say the word: pineapple"), |line| {
            lines.push(line);
            true
        }, cancelled)
        .await
        .unwrap();

        assert_eq!(end.code, Some(0), "stderr: {}", end.stderr);
        assert!(!end.cancelled);
        let init = lines.iter().find(|l| l.contains(r#""subtype":"init""#)).expect("no init line");
        assert!(init.contains(r#""tools":[]"#), "tools were enabled: {init}");
        assert!(init.contains(r#""mcp_servers":[]"#), "MCP servers were loaded: {init}");
        assert!(lines.iter().any(|l| l.contains("text_delta")), "no streamed text");
        let result = lines.iter().find(|l| l.contains(r#""type":"result""#)).expect("no result line");
        assert!(result.to_lowercase().contains("pineapple"), "unexpected answer: {result}");
        assert!(result.contains(r#""is_error":false"#), "{result}");
    }

    #[tokio::test]
    #[ignore = "runs the real Claude Code"]
    async fn stopping_ends_the_real_claude_code_quickly() {
        let workdir = std::env::temp_dir().join("tutor-claude-test");
        let (cancel, cancelled) = oneshot::channel();
        let started = std::time::Instant::now();
        let mut cancel = Some(cancel);
        let end = run_claude(&installed_claude(), &workdir, request("Count from 1 to 400, one number per line."), |_line| {
            if let Some(cancel) = cancel.take() {
                let _ = cancel.send(());
            }
            true
        }, cancelled)
        .await
        .unwrap();
        assert!(end.cancelled);
        assert!(started.elapsed() < Duration::from_secs(30));
    }
}
