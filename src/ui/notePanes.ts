/**
 * A note's screen is up to three panes side by side: the chat, the web and
 * the note, in that order. Each one can be shown or hidden; the panes before
 * the last keep the width they were dragged to, and the last takes the rest.
 */

export type Pane = "chat" | "web" | "note";
export type ShownPanes = Readonly<Record<Pane, boolean>>;
/** the panes that have a width of their own (the note always takes the rest) */
export type PaneWidths = Readonly<Record<Exclude<Pane, "note">, number>>;

export const PANE_ORDER: readonly Pane[] = ["chat", "web", "note"];
export const PANE_MIN: Readonly<Record<Pane, number>> = { chat: 280, web: 360, note: 380 };
export const DEFAULT_WIDTHS: PaneWidths = { chat: 420, web: 560 };
export const PANEL_WIDTH = 340;
export const DIVIDER = 1;

const DEFAULT_SHOWN: ShownPanes = { chat: true, web: false, note: true };

export function shownList(shown: ShownPanes): Pane[] {
  return PANE_ORDER.filter((pane) => shown[pane]);
}

/** Show or hide one pane. The last pane shown stays. */
export function togglePane(shown: ShownPanes, pane: Pane): ShownPanes {
  const next = { ...shown, [pane]: !shown[pane] };
  return shownList(next).length === 0 ? shown : next;
}

/** The stored choice; before there was one, the earlier Chat / Note / Both choice. */
export function parsePanes(stored: string | null, oldView: string | null): ShownPanes {
  if (stored) {
    try {
      const value: unknown = JSON.parse(stored);
      if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        const parsed = { chat: record.chat === true, web: record.web === true, note: record.note === true };
        if (shownList(parsed).length > 0) return parsed;
      }
    } catch {
      // a broken value is the same as none
    }
    return DEFAULT_SHOWN;
  }
  if (oldView === "chat") return { chat: true, web: false, note: false };
  if (oldView === "note") return { chat: false, web: false, note: true };
  return DEFAULT_SHOWN;
}

export interface PaneLayout {
  /** the width of each shown pane, left to right */
  sizes: number[];
  /** CSS grid columns: the panes, the dividers between them, and the questions column */
  columns: string;
  /** the questions panel has a column of its own (otherwise it lies over the note) */
  panelColumn: boolean;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

export function layoutPanes(shown: ShownPanes, widths: PaneWidths, room: number, panelOpen: boolean): PaneLayout {
  const panes = shownList(shown);
  const last = panes[panes.length - 1];
  const sized = panes.slice(0, -1) as Exclude<Pane, "note">[];
  const dividers = (panes.length - 1) * DIVIDER;
  const fits = room - PANEL_WIDTH - dividers >= sum(panes.map((pane) => PANE_MIN[pane]));
  // a panel laid over the web page would be hidden under it
  const panelColumn = panelOpen && (fits || last === "web");
  const space = Math.max(0, room - dividers - (panelColumn ? PANEL_WIDTH : 0));

  let sizes = sized.map((pane) => Math.max(PANE_MIN[pane], widths[pane]));
  let deficit = PANE_MIN[last] - (space - sum(sizes));
  for (let i = sizes.length - 1; i >= 0 && deficit > 0; i--) {
    const give = Math.min(deficit, sizes[i] - PANE_MIN[sized[i]]);
    sizes[i] -= give;
    deficit -= give;
  }
  if (deficit > 0) {
    // not even the minimums fit: every pane gives up the same share
    const scale = space / (sum(sizes) + PANE_MIN[last]);
    sizes = sizes.map((size) => Math.floor(size * scale));
  }
  const all = [...sizes, space - sum(sizes)];

  const columns = [...sizes.flatMap((size) => [`${size}px`, `${DIVIDER}px`]), "minmax(0, 1fr)"];
  if (panelColumn) columns.push(`${PANEL_WIDTH}px`);
  return { sizes: all, columns: columns.join(" "), panelColumn };
}

/**
 * The widths after dragging divider `index` (the one after the index-th shown
 * pane) to `x`, measured from the left edge of the panes. A pane can grow
 * until the panes after it are at their smallest; those keep the width they
 * were given, and get it back when there is room again.
 */
export function resizePane(shown: ShownPanes, widths: PaneWidths, room: number, panelOpen: boolean, index: number, x: number): PaneWidths {
  const panes = shownList(shown);
  const pane = panes[index];
  if (!pane || pane === "note" || index >= panes.length - 1) return widths;
  const layout = layoutPanes(shown, widths, room, panelOpen);
  const left = paneStart(layout.sizes, index);
  const dividers = (panes.length - 1) * DIVIDER;
  const after = sum(panes.slice(index + 1).map((next) => PANE_MIN[next]));
  const max = room - dividers - (layout.panelColumn ? PANEL_WIDTH : 0) - sum(layout.sizes.slice(0, index)) - after;
  const width = Math.round(Math.min(Math.max(PANE_MIN[pane], max), Math.max(PANE_MIN[pane], x - left)));
  return { ...widths, [pane]: width };
}

/** The stored widths; before there were any, the chat's width from when it was the only pane beside the note. */
export function parseWidths(stored: string | null, oldChatWidth: string | null): PaneWidths {
  const width = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
  if (stored) {
    try {
      const value: unknown = JSON.parse(stored);
      if (typeof value === "object" && value !== null) {
        const record = value as Record<string, unknown>;
        return { chat: width(record.chat, DEFAULT_WIDTHS.chat), web: width(record.web, DEFAULT_WIDTHS.web) };
      }
    } catch {
      // a broken value is the same as none
    }
    return DEFAULT_WIDTHS;
  }
  return { ...DEFAULT_WIDTHS, chat: width(Number(oldChatWidth), DEFAULT_WIDTHS.chat) };
}

/** The left edge of the index-th shown pane, from the left edge of the panes. */
export function paneStart(sizes: readonly number[], index: number): number {
  return sum(sizes.slice(0, index)) + index * DIVIDER;
}
