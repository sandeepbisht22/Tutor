import { describe, expect, it } from "vitest";
import { DEFAULT_WIDTHS, DIVIDER, layoutPanes, PANE_MIN, PANEL_WIDTH, paneStart, parsePanes, parseWidths, resizePane, shownList, togglePane, type ShownPanes } from "./notePanes";

const shown = (...panes: ("chat" | "web" | "note")[]): ShownPanes => ({
  chat: panes.includes("chat"),
  web: panes.includes("web"),
  note: panes.includes("note"),
});
const widths = { chat: 420, web: 560 };

describe("which panes a note shows", () => {
  it("switches each pane on and off, but never the last one shown", () => {
    expect(togglePane(shown("chat", "note"), "web")).toEqual(shown("chat", "web", "note"));
    expect(togglePane(shown("chat", "note"), "chat")).toEqual(shown("note"));
    expect(togglePane(shown("note"), "note")).toEqual(shown("note"));
  });

  it("lists them in their order on screen: chat, web, note", () => {
    expect(shownList(shown("note", "web", "chat"))).toEqual(["chat", "web", "note"]);
  });

  it("reads the stored choice, and carries over the earlier Chat / Note / Both one", () => {
    expect(parsePanes(JSON.stringify(shown("web", "note")), null)).toEqual(shown("web", "note"));
    expect(parsePanes(null, "split")).toEqual(shown("chat", "note"));
    expect(parsePanes(null, "chat")).toEqual(shown("chat"));
    expect(parsePanes(null, "note")).toEqual(shown("note"));
    expect(parsePanes(null, null)).toEqual(shown("chat", "note"));
    expect(parsePanes("{broken", null)).toEqual(shown("chat", "note"));
    expect(parsePanes(JSON.stringify(shown()), null)).toEqual(shown("chat", "note"));
  });
});

describe("laying the panes out", () => {
  const total = (layout: { sizes: number[] }, panes: number, panel = false) =>
    layout.sizes.reduce((sum, size) => sum + size, 0) + (panes - 1) * DIVIDER + (panel ? PANEL_WIDTH : 0);

  it("gives the panes before the last their own width and the last one the rest", () => {
    const layout = layoutPanes(shown("chat", "web", "note"), widths, 1600, false);
    expect(layout.sizes).toEqual([420, 560, 1600 - 420 - 560 - 2]);
    expect(layout.columns).toBe("420px 1px 560px 1px minmax(0, 1fr)");
    expect(layout.panelColumn).toBe(false);
  });

  it("one pane fills everything", () => {
    expect(layoutPanes(shown("web"), widths, 900, false)).toMatchObject({ sizes: [900], columns: "minmax(0, 1fr)" });
  });

  it("shrinks the panes beside the last one, nearest first, so the last keeps its minimum", () => {
    const layout = layoutPanes(shown("chat", "web", "note"), widths, 1200, false);
    expect(layout.sizes[2]).toBe(PANE_MIN.note);
    expect(layout.sizes[0]).toBe(420);
    expect(total(layout, 3)).toBe(1200);
  });

  it("squeezes every pane in proportion when even their minimums do not fit", () => {
    const layout = layoutPanes(shown("chat", "web", "note"), widths, 700, false);
    expect(total(layout, 3)).toBeLessThanOrEqual(700);
    expect(layout.sizes.every((size) => size > 0)).toBe(true);
  });

  it("gives the questions their own column when there is room, and lays them over the note otherwise", () => {
    expect(layoutPanes(shown("chat", "note"), widths, 1400, true)).toMatchObject({
      panelColumn: true,
      columns: `420px 1px minmax(0, 1fr) ${PANEL_WIDTH}px`,
    });
    expect(layoutPanes(shown("chat", "note"), widths, 1000, true).panelColumn).toBe(false);
  });

  it("never lays the questions over the web page, which would cover them", () => {
    expect(layoutPanes(shown("chat", "web"), widths, 900, true).panelColumn).toBe(true);
  });
});

describe("dragging a divider", () => {
  it("sets the width of the pane on its left, within limits", () => {
    const panes = shown("chat", "web", "note");
    expect(resizePane(panes, widths, 1600, false, 0, 500)).toEqual({ chat: 500, web: 560 });
    // the web pane starts after the chat and its divider
    expect(resizePane(panes, widths, 1600, false, 1, 421 + 600)).toEqual({ chat: 420, web: 600 });
    expect(resizePane(panes, widths, 1600, false, 0, 10)).toEqual({ chat: PANE_MIN.chat, web: 560 });
    // the note and the web pane after it keep their minimums
    expect(resizePane(panes, widths, 1600, false, 0, 1500).chat).toBe(1600 - 2 - PANE_MIN.web - PANE_MIN.note);
  });

  it("takes room from the web pane once the note is at its smallest", () => {
    const panes = shown("chat", "web", "note");
    // 420 + 560 + 380 fills 1362 exactly: the note is already at its minimum
    const next = resizePane(panes, widths, 1362, false, 0, 500);
    expect(next).toEqual({ chat: 500, web: 560 });
    const layout = layoutPanes(panes, next, 1362, false);
    expect(layout.sizes).toEqual([500, 480, PANE_MIN.note]);
    // the web pane gets its width back when the chat is made narrow again
    expect(layoutPanes(panes, resizePane(panes, next, 1362, false, 0, 420), 1362, false).sizes).toEqual([420, 560, PANE_MIN.note]);
  });
});

describe("remembered widths", () => {
  it("reads the stored widths", () => {
    expect(parseWidths(JSON.stringify({ chat: 380.4, web: 640 }), null)).toEqual({ chat: 380, web: 640 });
  });

  it("uses the defaults for missing, broken or silly values", () => {
    expect(parseWidths(JSON.stringify({ chat: "wide", web: -4 }), null)).toEqual(DEFAULT_WIDTHS);
    expect(parseWidths("{not json", "500")).toEqual(DEFAULT_WIDTHS);
    expect(parseWidths(null, null)).toEqual(DEFAULT_WIDTHS);
  });

  it("keeps the chat width chosen before there was a web pane", () => {
    expect(parseWidths(null, "500")).toEqual({ chat: 500, web: DEFAULT_WIDTHS.web });
    expect(parseWidths(null, "nonsense")).toEqual(DEFAULT_WIDTHS);
  });
});

describe("paneStart", () => {
  it("counts the panes and dividers before a pane", () => {
    expect(paneStart([400, 500, 300], 0)).toBe(0);
    expect(paneStart([400, 500, 300], 1)).toBe(400 + DIVIDER);
    expect(paneStart([400, 500, 300], 2)).toBe(900 + 2 * DIVIDER);
  });
});
