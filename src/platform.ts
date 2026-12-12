import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { newId } from "./lib/id";
import type { ClaudeCodeExit, ClaudeCodeRunner } from "./llm/claudeCode";

/**
 * Everything that differs between the desktop app and the browser preview
 * (`npm run dev` without Tauri) goes through this file.
 */

export const desktop = isTauri();

/** Which of Tutor's two windows this page is: the main one, or the sticky question. */
export async function windowKind(): Promise<"main" | "sticky"> {
  if (desktop) {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return getCurrentWindow().label === "sticky" ? "sticky" : "main";
  }
  return location.hash === "#sticky" ? "sticky" : "main";
}

// ---------- events between the two windows ----------

export type TutorEvent =
  | "tutor://data-changed" // something was saved; other windows should reload what they show
  | "tutor://practising" // payload: boolean — a practice session is open in the main window
  | "tutor://tick" // sent by the desktop shell every 15 s to the sticky window
  | "tutor://pause-stickies" // payload: minutes — chosen from the tray menu
  | "tutor://engine-progress" // payload: EngineProgress — while the built-in AI is being downloaded
  | "browser-state"; // payload: BrowserState — sent by the desktop shell as the Web pane's page changes

const channel = !desktop && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tutor") : null;

export async function emitEvent(name: TutorEvent, payload?: unknown): Promise<void> {
  if (desktop) {
    const { emit } = await import("@tauri-apps/api/event");
    await emit(name, payload);
  } else {
    channel?.postMessage({ name, payload });
  }
}

/** Listen for an event from the other window or the shell. Returns a function that stops listening. */
export function onEvent<T = unknown>(name: TutorEvent, handler: (payload: T) => void): () => void {
  if (desktop) {
    let stop: (() => void) | undefined;
    let cancelled = false;
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<T>(name, (event) => handler(event.payload)).then((unlisten) => {
        if (cancelled) unlisten();
        else stop = unlisten;
      }),
    );
    return () => {
      cancelled = true;
      stop?.();
    };
  }
  const listener = (event: MessageEvent<{ name: string; payload: T }>) => {
    if (event.data.name === name) handler(event.data.payload);
  };
  channel?.addEventListener("message", listener);
  return () => channel?.removeEventListener("message", listener);
}

// ---------- windows ----------

export const showMainWindow = () => (desktop ? invoke<void>("show_main") : Promise.resolve());
export const showSticky = () => (desktop ? invoke<void>("sticky_show") : Promise.resolve());
export const hideSticky = () => (desktop ? invoke<void>("sticky_hide") : Promise.resolve());
export const compactSticky = (compact: boolean) =>
  desktop ? invoke<void>("sticky_compact", { compact }) : Promise.resolve();

// ---------- secrets (cloud API keys) ----------

const keyName = (provider: string) => `api-key-${provider}`;

/** In the desktop app keys live in the system keychain. The browser preview keeps them for the tab only. */
export async function getApiKey(provider: string): Promise<string | null> {
  if (desktop) return invoke<string | null>("secret_get", { name: keyName(provider) });
  return sessionStorage.getItem(keyName(provider));
}

export async function setApiKey(provider: string, value: string): Promise<void> {
  if (desktop) await invoke("secret_set", { name: keyName(provider), value });
  else sessionStorage.setItem(keyName(provider), value);
}

export async function deleteApiKey(provider: string): Promise<void> {
  if (desktop) await invoke("secret_delete", { name: keyName(provider) });
  else sessionStorage.removeItem(keyName(provider));
}

// ---------- system ----------

export async function totalMemoryGb(): Promise<number | null> {
  if (!desktop) return null;
  try {
    return await invoke<number>("total_memory_gb");
  } catch {
    return null;
  }
}

export async function launchAtLoginEnabled(): Promise<boolean> {
  if (!desktop) return false;
  try {
    const { isEnabled } = await import("@tauri-apps/plugin-autostart");
    return await isEnabled();
  } catch {
    return false;
  }
}

export async function setLaunchAtLogin(on: boolean): Promise<void> {
  if (!desktop) return;
  const { enable, disable } = await import("@tauri-apps/plugin-autostart");
  await (on ? enable() : disable());
}

// ---------- the built-in AI engine (desktop app only) ----------

export interface EngineStatus {
  /** the engine and its model are on this computer */
  installed: boolean;
  installing: boolean;
  running: boolean;
  modelName: string;
}

export interface EngineProgress {
  stage: "engine" | "unpacking" | "model";
  received: number;
  total: number;
}

const NO_ENGINE: EngineStatus = { installed: false, installing: false, running: false, modelName: "" };

export async function engineStatus(): Promise<EngineStatus> {
  if (!desktop) return NO_ENGINE;
  try {
    return await invoke<EngineStatus>("engine_status");
  } catch {
    return NO_ENGINE;
  }
}

/** Download the engine and model. Resolves when both are on disk; rejects with a readable reason. */
export const engineInstall = () => invoke<void>("engine_install");
export const engineCancel = () => invoke<void>("engine_cancel");
/** Start the engine if needed and wait until the model is loaded. Returns its local port. */
export const engineEnsureRunning = () => invoke<number>("engine_ensure_running");
export const engineRemove = () => invoke<void>("engine_remove");

// ---------- Claude Code, for the user's Claude plan (desktop app only) ----------

export interface ClaudeCodeStatus {
  found: boolean;
  /** where the program is */
  path: string;
  /** e.g. "2.1.302"; empty when unknown */
  version: string;
}

/** Null in the browser preview, which cannot start programs. */
export async function claudeCodeStatus(): Promise<ClaudeCodeStatus | null> {
  if (!desktop) return null;
  try {
    return await invoke<ClaudeCodeStatus>("claude_code_status");
  } catch {
    return { found: false, path: "", version: "" };
  }
}

type ClaudeEvent =
  | { kind: "line"; line: string }
  | { kind: "exit"; code: number | null; stderr: string; cancelled: boolean };

/**
 * Runs `claude` in the desktop shell (src-tauri/src/claude.rs). Its output
 * lines and then its exit arrive in order on one channel.
 */
export const claudeCodeRunner: ClaudeCodeRunner | undefined = desktop
  ? {
      async run(request, onLine, signal) {
        if (signal?.aborted) return { code: null, stderr: "", cancelled: true };
        const id = newId();
        let finish: ((exit: ClaudeCodeExit) => void) | undefined;
        // Stop counts at once, even if Claude Code has not started yet; lines after it are dropped.
        const stop = () => {
          void invoke("claude_code_cancel", { id }).catch(() => undefined);
          finish?.({ code: null, stderr: "", cancelled: true });
        };
        signal?.addEventListener("abort", stop, { once: true });
        try {
          return await new Promise<ClaudeCodeExit>((resolve, reject) => {
            let settled = false;
            finish = (exit) => {
              if (settled) return;
              settled = true;
              resolve(exit);
            };
            const channel = new Channel<ClaudeEvent>();
            channel.onmessage = (event) => {
              if (settled) return;
              if (event.kind === "line") onLine(event.line);
              else finish?.({ code: event.code, stderr: event.stderr, cancelled: event.cancelled });
            };
            invoke("claude_code_run", { id, request, onEvent: channel }).catch((problem: unknown) => {
              settled = true;
              reject(problem);
            });
          });
        } finally {
          signal?.removeEventListener("abort", stop);
        }
      },
    }
  : undefined;

// ---------- Ollama, started by Tutor when it is installed but not running (desktop app only) ----------

/** "running": it already was; "started": Tutor just started it; "missing": it is not installed. */
export type OllamaState = "running" | "started" | "missing";

/** Start Ollama if it is installed but stopped. Rejects with a readable reason when it does not start. */
export async function ollamaStart(): Promise<OllamaState> {
  if (!desktop) return "missing";
  return invoke<OllamaState>("ollama_start");
}

// ---------- the browser in the Web pane (desktop app only) ----------

/** Where the browser is. Each event sets only the fields that changed. */
export interface BrowserState {
  url: string;
  title?: string;
  loading?: boolean;
}

/** The text of the page being shown, or of the part the student selected. */
export interface PageText {
  url: string;
  title: string;
  text: string;
  selection: boolean;
}

/** The browser preview cannot show other websites inside Tutor; only the desktop app has a browser. */
export const browserAvailable = desktop;

/** Open a web page (http or https only) in the browser, creating the browser the first time. */
export const browserOpen = (url: string) => invoke<void>("browser_open", { url });
/**
 * Placing and hiding are sent one after another, never side by side: the shell
 * runs each command on its own, and a hide overtaken by an earlier place would
 * leave the browser over a dialog.
 */
let browserMoves: Promise<unknown> = Promise.resolve();
function inTurn<T>(move: () => Promise<T>): Promise<T> {
  const result = browserMoves.then(move, move);
  browserMoves = result.catch(() => undefined);
  return result;
}

/** Put the browser over a box of the window, in CSS pixels, and show it. False when there is no browser yet. */
export const browserPlace = (box: { x: number; y: number; width: number; height: number }) =>
  inTurn(() => invoke<boolean>("browser_place", { ...box }));
export const browserHide = () => inTurn(() => invoke<void>("browser_hide"));
export const browserGo = (to: "back" | "forward" | "reload") => invoke<void>("browser_go", { to });
export const browserRead = () => invoke<PageText>("browser_read");
