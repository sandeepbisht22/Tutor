import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from "react";
import {
  DEFAULT_WIDTHS,
  layoutPanes,
  paneStart,
  parsePanes,
  parseWidths,
  resizePane,
  shownList,
  togglePane,
  type Pane,
  type PaneLayout,
  type PaneWidths,
  type ShownPanes,
} from "./notePanes";

const PANES_KEY = "tutor.note-panes";
const WIDTHS_KEY = "tutor.note-pane-widths";
/** what was remembered before there was a web pane */
const OLD_VIEW_KEY = "tutor.note-view";
const OLD_WIDTH_KEY = "tutor.chat-width";
/** how far an arrow key moves a divider */
const STEP = 24;

export interface Panes {
  shown: ShownPanes;
  /** the shown panes, left to right */
  order: Pane[];
  /** null until the screen has been measured */
  layout: PaneLayout | null;
  toggle(pane: Pane): void;
  show(pane: Pane): void;
  /** divider `index` (after the index-th shown pane) dragged to a point in the window */
  drag(index: number, clientX: number): void;
  step(index: number, direction: 1 | -1): void;
  reset(index: number): void;
}

/** Which of a note's panes are shown, and how wide they are; both remembered for next time. */
export function usePanes(container: RefObject<HTMLElement | null>, panelOpen: boolean): Panes {
  const [shown, setShown] = useState<ShownPanes>(() => parsePanes(readStored(PANES_KEY), readStored(OLD_VIEW_KEY)));
  const [widths, setWidths] = useState<PaneWidths>(() => parseWidths(readStored(WIDTHS_KEY), readStored(OLD_WIDTH_KEY)));
  const [room, setRoom] = useState<number | null>(null);

  // measured before the first paint, so the panes do not jump into place
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setRoom(element.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [container]);

  useEffect(() => store(PANES_KEY, JSON.stringify(shown)), [shown]);
  useEffect(() => store(WIDTHS_KEY, JSON.stringify(widths)), [widths]);

  const toggle = useCallback((pane: Pane) => setShown((current) => togglePane(current, pane)), []);
  const show = useCallback((pane: Pane) => setShown((current) => (current[pane] ? current : { ...current, [pane]: true })), []);

  const layout = room === null ? null : layoutPanes(shown, widths, room, panelOpen);
  const order = shownList(shown);

  const drag = (index: number, clientX: number) => {
    const left = container.current?.getBoundingClientRect().left ?? 0;
    if (room !== null) setWidths((current) => resizePane(shown, current, room, panelOpen, index, clientX - left));
  };
  const step = (index: number, direction: 1 | -1) => {
    if (room === null || layout === null) return;
    const edge = paneStart(layout.sizes, index) + layout.sizes[index] + direction * STEP;
    setWidths((current) => resizePane(shown, current, room, panelOpen, index, edge));
  };
  const reset = (index: number) => {
    const pane = order[index];
    if (pane === "chat" || pane === "web") setWidths((current) => ({ ...current, [pane]: DEFAULT_WIDTHS[pane] }));
  };

  return { shown, order, layout, toggle, show, drag, step, reset };
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // remembering the layout is optional
  }
}
