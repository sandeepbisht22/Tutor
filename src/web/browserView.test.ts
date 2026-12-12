import { describe, expect, it } from "vitest";
import { defaultQuestion, hasArea, nextView, NO_PAGE, overlaps, readIsOf, roundBox, sameBox } from "./browserView";

describe("nextView", () => {
  it("starts loading a first page with no title yet", () => {
    expect(nextView(NO_PAGE, { url: "https://a.dev/", loading: true })).toEqual({ url: "https://a.dev/", title: "", loading: true, problem: "" });
  });

  it("keeps the title while the same page finishes loading", () => {
    const view = { url: "https://a.dev/", title: "A", loading: true, problem: "" };
    expect(nextView(view, { url: "https://a.dev/", loading: false })).toEqual({ url: "https://a.dev/", title: "A", loading: false, problem: "" });
  });

  it("forgets the old title and problem when another page starts", () => {
    const view = { url: "https://a.dev/", title: "A", loading: false, problem: "Could not open it." };
    expect(nextView(view, { url: "https://b.dev/", loading: true })).toEqual({ url: "https://b.dev/", title: "", loading: true, problem: "" });
  });

  it("takes a title and its address together, without touching loading", () => {
    const view = { url: "https://a.dev/", title: "", loading: true, problem: "" };
    expect(nextView(view, { url: "https://a.dev/next", title: "Next" })).toEqual({ url: "https://a.dev/next", title: "Next", loading: true, problem: "" });
  });

  it("ignores an empty address", () => {
    const view = { url: "https://a.dev/", title: "A", loading: false, problem: "Slow" };
    expect(nextView(view, { url: "", title: "B" })).toEqual({ url: "https://a.dev/", title: "B", loading: false, problem: "Slow" });
  });
});

describe("boxes", () => {
  it("rounds the edges, not the sizes, so neighbours still meet", () => {
    expect(roundBox({ x: 10.4, y: 46.6, width: 300.4, height: 200.2 })).toEqual({ x: 10, y: 47, width: 301, height: 200 });
  });

  it("compares by value", () => {
    expect(sameBox({ x: 1, y: 2, width: 3, height: 4 }, { x: 1, y: 2, width: 3, height: 4 })).toBe(true);
    expect(sameBox({ x: 1, y: 2, width: 3, height: 4 }, { x: 1, y: 2, width: 3, height: 5 })).toBe(false);
    expect(sameBox(null, null)).toBe(true);
    expect(sameBox(null, { x: 0, y: 0, width: 0, height: 0 })).toBe(false);
  });

  it("overlaps only when the boxes share some area", () => {
    const pane = { x: 400, y: 100, width: 500, height: 600 };
    expect(overlaps({ x: 600, y: 650, width: 300, height: 40 }, pane)).toBe(true); // a toast over the pane
    expect(overlaps({ x: 0, y: 0, width: 1400, height: 900 }, pane)).toBe(true); // a scrim over everything
    expect(overlaps({ x: 0, y: 100, width: 400, height: 600 }, pane)).toBe(false); // the pane beside it
    expect(overlaps({ x: 600, y: 650, width: 0, height: 0 }, pane)).toBe(false); // nothing shown
  });

  it("has an area only when it is at least a pixel each way", () => {
    expect(hasArea({ x: 0, y: 0, width: 0, height: 100 })).toBe(false);
    expect(hasArea({ x: 0, y: 0, width: 10, height: 10 })).toBe(true);
  });
});

describe("defaultQuestion", () => {
  it("asks about the page, or about the part selected", () => {
    expect(defaultQuestion(false)).toBe("Explain this page.");
    expect(defaultQuestion(true)).toBe("Explain this part of the page.");
  });
});

describe("readIsOf: the page read is the one that was asked for", () => {
  const asked = "https://en.wikipedia.org/wiki/Mutex";
  it("is when the browser started loading after the request", () => {
    expect(readIsOf({ asked, before: "https://google.com/", read: asked, started: true })).toBe(true);
    // a redirect somewhere else is still the page asked for
    expect(readIsOf({ asked: "https://t.co/x", before: "", read: "https://example.com/post", started: true })).toBe(true);
  });

  it("is not when nothing started loading (the address could not be reached)", () => {
    expect(readIsOf({ asked, before: "https://google.com/", read: "https://google.com/", started: false })).toBe(false);
  });

  it("is not when the old page is still the one shown", () => {
    expect(readIsOf({ asked, before: "https://google.com/", read: "https://google.com/", started: true })).toBe(false);
  });

  it("is when the page asked for was already open", () => {
    expect(readIsOf({ asked, before: asked, read: asked, started: true })).toBe(true);
  });
});
