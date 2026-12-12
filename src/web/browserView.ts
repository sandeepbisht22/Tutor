/**
 * What the Web pane knows about its browser, built from the events the
 * desktop shell sends as pages load. Kept free of Tauri so it can be tested.
 */

export interface BrowserView {
  /** the page being shown; empty before the first page is opened */
  url: string;
  /** the page's title; empty until the page has one */
  title: string;
  loading: boolean;
  /** why the last page asked for could not be opened; empty when it was */
  problem: string;
}

/** One event from the shell: only the fields that changed are set. */
export interface BrowserChange {
  url: string;
  title?: string;
  loading?: boolean;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const NO_PAGE: BrowserView = { url: "", title: "", loading: false, problem: "" };

/** The view after one event. A new address forgets the old page's title and any problem. */
export function nextView(view: BrowserView, change: BrowserChange): BrowserView {
  const url = change.url || view.url;
  const moved = url !== view.url;
  return {
    url,
    title: change.title ?? (moved ? "" : view.title),
    loading: change.loading ?? view.loading,
    problem: moved ? "" : view.problem,
  };
}

/** A box in whole pixels, so tiny differences do not move the browser again and again. */
export function roundBox(box: Box): Box {
  const x = Math.round(box.x);
  const y = Math.round(box.y);
  return { x, y, width: Math.max(0, Math.round(box.x + box.width) - x), height: Math.max(0, Math.round(box.y + box.height) - y) };
}

export function sameBox(a: Box | null, b: Box | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** Do two boxes share any area? (Touching edges do not count.) */
export function overlaps(a: Box, b: Box): boolean {
  return hasArea(a) && hasArea(b) && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Does a box cover anything? The browser is hidden for an empty one. */
export function hasArea(box: Box): boolean {
  return box.width >= 1 && box.height >= 1;
}

/** The question a message asks when it is only a page: "Explain this page." */
export function defaultQuestion(selection: boolean): string {
  return selection ? "Explain this part of the page." : "Explain this page.";
}

/**
 * Is the page read the one that was asked for? Not when nothing started
 * loading after the request (the address could not be reached), nor when the
 * page from before is still the one shown: then the old page would be sent
 * as if it were the new one.
 */
export function readIsOf(load: { asked: string; before: string; read: string; started: boolean }): boolean {
  if (!load.started) return false;
  return load.read !== load.before || load.read === load.asked;
}
