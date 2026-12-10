import DOMPurify from "dompurify";
import { marked } from "marked";
import { tablesAsLists, trimCodeBlockEnds } from "./noteMarkdown";

/**
 * A model's Markdown as safe HTML: for showing an answer in the chat, and for
 * putting it into a note (the editor then keeps only what a note can hold).
 * Pictures, media and styles are left out (they could load from other servers
 * and tell them what is being read), and links do not navigate inside the app
 * (see NoteChat).
 */

/** Nothing that loads from elsewhere or acts like a form. */
const FORBID_TAGS = ["img", "picture", "source", "video", "audio", "track", "style", "form", "input", "button", "svg", "math"];
/** Inline styles and these attributes can also load a file from another server. */
const FORBID_ATTR = ["style", "srcset", "poster", "background"];

const purifier = DOMPurify();
purifier.addHook("afterSanitizeAttributes", (node) => {
  if (node.tagName === "A") {
    node.setAttribute("title", node.getAttribute("href") ?? "");
    node.removeAttribute("target");
  }
});

export function markdownToHtml(markdown: string): string {
  const html = marked.parse(markdown, { gfm: true, async: false });
  return purifier.sanitize(html, { FORBID_TAGS, FORBID_ATTR, USE_PROFILES: { html: true } });
}

/** An answer as HTML a note can hold: tables become lists, code blocks end with their last line. */
export function markdownToNoteHtml(markdown: string): string {
  return trimCodeBlockEnds(markdownToHtml(tablesAsLists(markdown)));
}
