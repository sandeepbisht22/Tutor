// Tutor's own commands are listed here, so the capabilities (capabilities/default.json)
// decide which webviews may call them. Only Tutor's two windows are granted them: the
// web browser inside the main window may call none, even if a page there ever reached
// Tutor's own address. A new command must be added here and granted there.
const COMMANDS: &[&str] = &[
    "browser_open",
    "browser_place",
    "browser_hide",
    "browser_go",
    "browser_read",
    "claude_code_status",
    "claude_code_run",
    "claude_code_cancel",
    "engine_status",
    "engine_install",
    "engine_cancel",
    "engine_ensure_running",
    "engine_stop",
    "engine_remove",
    "ollama_start",
    "secret_set",
    "secret_get",
    "secret_delete",
    "total_memory_gb",
    "show_main",
    "sticky_show",
    "sticky_hide",
    "sticky_compact",
];

fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("failed to run tauri-build");
}
