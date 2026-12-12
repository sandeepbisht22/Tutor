import { listen as listenTo } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import type { SharedPage } from "../domain/types";
import { browserAvailable, browserOpen, browserRead, type BrowserState, type TutorEvent } from "../platform";
import { nextView, NO_PAGE, readIsOf, type BrowserView } from "./browserView";

/**
 * Tutor has one browser, made by the desktop shell the first time a page is
 * opened and kept while the app runs. Each note's Web pane shows it; this
 * module holds what it shows, so every pane and the chat agree.
 */

/** a page that never says it finished still stops showing as loading */
const LOADING_LIMIT = 25_000;
/** how long the chat waits for a page before reading what is there */
const READ_WAIT = 12_000;
/** after loading, a moment for pages that draw their text with JavaScript */
const SETTLE = 700;

let view: BrowserView = NO_PAGE;
const STATE_EVENT: TutorEvent = "browser-state";

/** how many pages the shell has started loading, so a reader can tell a new start from an old one */
let starts = 0;
/** set once the shell's events are being received */
let listening: Promise<void> | null = null;
let loadingTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const openedListeners = new Set<() => void>();

function update(next: BrowserView): void {
  if (next.url === view.url && next.title === view.title && next.loading === view.loading && next.problem === view.problem) return;
  view = next;
  clearTimeout(loadingTimer);
  if (view.loading) {
    const url = view.url;
    loadingTimer = setTimeout(() => {
      if (view.url === url) update({ ...view, loading: false });
    }, LOADING_LIMIT);
  }
  for (const listener of listeners) listener();
}

/** Start receiving the shell's events. Resolves once they arrive, so no page start is missed. */
function listen(): Promise<void> {
  if (!browserAvailable) return Promise.resolve();
  listening ??= listenTo<BrowserState>(STATE_EVENT, (event) => {
    if (event.payload.loading === true) starts += 1;
    update(nextView(view, event.payload));
  }).then(
    () => undefined,
    (problem: unknown) => {
      listening = null; // tried again next time
      throw problem;
    },
  );
  return listening;
}

function subscribe(listener: () => void): () => void {
  // a failure shows up when a page is opened (openPage waits for this too)
  listen().catch(() => undefined);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the browser shows, kept up to date as pages load. */
export function useBrowserView(): BrowserView {
  return useSyncExternalStore(subscribe, () => view);
}

/** Called after a page was opened, so a pane can put the browser in place (it is made on the first page). */
export function onPageOpened(listener: () => void): () => void {
  openedListeners.add(listener);
  return () => {
    openedListeners.delete(listener);
  };
}

/**
 * Open a web page in the browser. When it cannot be opened the Web pane says
 * why, and the promise rejects with the same reason.
 */
export async function openPage(url: string): Promise<void> {
  const before = view;
  update(nextView(view, { url, loading: true }));
  try {
    await listen();
    await browserOpen(url);
  } catch (problem) {
    update({ ...before, problem: readable(problem) });
    throw problem;
  }
  for (const listener of openedListeners) listener();
}

/** The Web pane's problem was read. */
export function dismissProblem(): void {
  update({ ...view, problem: "" });
}

function readable(problem: unknown): string {
  if (problem instanceof Error) return problem.message;
  return typeof problem === "string" && problem !== "" ? problem : "The page could not be opened.";
}

/** The text of the page being shown, or of the part the student selected. */
export async function readPage(): Promise<SharedPage> {
  const page = await browserRead();
  return { url: page.url, title: page.title.trim(), text: page.text, selection: page.selection };
}

/**
 * Open a page, wait for it to load, and read it. A page that is slow is read
 * as far as it got; one that could not be reached is not read at all, so the
 * page shown before is never sent in its place.
 */
export async function openAndRead(url: string, signal: AbortSignal): Promise<SharedPage> {
  const before = view.url;
  const startsBefore = starts;
  await openPage(url);
  await untilLoaded(startsBefore, signal);
  await pause(SETTLE, signal);
  const page = await readPage();
  if (!readIsOf({ asked: url, before, read: page.url, started: starts > startsBefore })) {
    throw new Error("The page could not be opened.");
  }
  return page;
}

/** Until a page that started after `startsBefore` has finished loading, or READ_WAIT has passed. */
function untilLoaded(startsBefore: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      listeners.delete(check);
      signal.removeEventListener("abort", stop);
    };
    const check = () => {
      // an earlier page finishing does not count
      if (starts === startsBefore || view.loading) return;
      done();
      resolve();
    };
    const stop = () => {
      done();
      reject(new DOMException("Stopped", "AbortError"));
    };
    const timer = setTimeout(() => {
      done();
      resolve();
    }, READ_WAIT);
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    listeners.add(check);
    check();
  });
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Stopped", "AbortError"));
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException("Stopped", "AbortError"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
}
