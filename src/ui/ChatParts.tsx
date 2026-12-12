import { Check, Copy, FilePlus2, Globe, MessageCircle, X } from "lucide-react";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import type { ChatEntry, SharedPage } from "../domain/types";
import { isWebUrl, shortAddress } from "../web/address";
import { markdownToHtml } from "./markdown";

/** Opens a web address in the Web pane. */
export type OpenLink = (url: string) => void;

export function Answer({ entry, onAddToNote, onOpenLink }: { entry: ChatEntry; onAddToNote(markdown: string): void; onOpenLink: OpenLink }) {
  const [done, setDone] = useState<"added" | "copied" | null>(null);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setDone(null), 1800);
    return () => clearTimeout(timer);
  }, [done]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(entry.content);
      setDone("copied");
    } catch {
      // the clipboard can be unavailable; nothing to undo
    }
  };

  return (
    <div className="chat-msg is-assistant">
      <Markdown text={entry.content} onOpenLink={onOpenLink} />
      <div className="chat-actions">
        <button
          className="btn-quiet"
          onClick={() => {
            onAddToNote(entry.content);
            setDone("added");
          }}
        >
          {done === "added" ? <Check size={14} /> : <FilePlus2 size={14} />}
          {done === "added" ? "Added to note" : "Add to note"}
        </button>
        <button className="btn-quiet" onClick={() => void copy()}>
          {done === "copied" ? <Check size={14} /> : <Copy size={14} />}
          {done === "copied" ? "Copied" : "Copy"}
        </button>
        {entry.model && <span className="chat-by">{entry.model}</span>}
      </div>
    </div>
  );
}

export function Markdown({ text, streaming = false, onOpenLink }: { text: string; streaming?: boolean; onOpenLink: OpenLink }) {
  const html = useMemo(() => markdownToHtml(text), [text]);
  // A link would replace Tutor in its own window: web links open in the Web pane instead, others do nothing.
  const onClick = (event: MouseEvent) => {
    const link = (event.target as HTMLElement).closest("a");
    if (!link) return;
    event.preventDefault();
    const href = link.getAttribute("href") ?? "";
    if (isWebUrl(href)) onOpenLink(href);
  };
  return <div className={`chat-md${streaming ? " is-streaming" : ""}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The page a message was sent with, above the message. Opens it again in the Web pane. */
export function PageCard({ page, onOpenLink }: { page: SharedPage; onOpenLink: OpenLink }) {
  const address = shortAddress(page.url);
  return (
    <button type="button" className="chat-page" title={`Open ${page.url}`} onClick={() => onOpenLink(page.url)}>
      <Globe size={14} aria-hidden="true" />
      <span className="chat-page-text">
        <span className="chat-page-title">{page.title || address}</span>
        <span className="chat-page-meta">{page.selection ? `Selected text · ${address}` : address}</span>
      </span>
    </button>
  );
}

/** The page that goes with the next message, in the message box. */
export function AttachedPage({ page, onRemove }: { page: SharedPage; onRemove(): void }) {
  const address = shortAddress(page.url);
  return (
    <div className="chat-attached">
      <Globe size={14} aria-hidden="true" />
      <span className="chat-page-text">
        <span className="chat-page-title">{page.title || address}</span>
        <span className="chat-page-meta">{page.selection ? `Selected text · ${address}` : address}</span>
      </span>
      <button type="button" className="icon-btn" aria-label="Remove the page" title="Remove the page" onClick={onRemove}>
        <X size={14} />
      </button>
    </div>
  );
}

export function Welcome({ topicName, noteTitle, onPick }: { topicName: string; noteTitle: string; onPick(text: string): void }) {
  const subject = noteTitle.trim() || topicName.trim();
  const starters = [
    subject ? `Explain ${subject} simply` : "Explain this topic simply",
    "What are the key ideas I should know?",
    "Check my note for mistakes",
    "Ask me a question to test me",
  ];
  return (
    <div className="chat-welcome">
      <span className="chat-welcome-icon" aria-hidden="true">
        <MessageCircle size={20} />
      </span>
      <h2>{topicName ? `Learn ${topicName} by asking` : "Learn by asking"}</h2>
      <p className="muted">Ask anything while you write. The AI reads this note, so it can build on it and point out mistakes.</p>
      <div className="chat-starters">
        {starters.map((starter) => (
          <button key={starter} className="chat-starter" onClick={() => onPick(starter)}>
            {starter}
          </button>
        ))}
      </div>
    </div>
  );
}

export function NoModel({ onOpenSettings }: { onOpenSettings(): void }) {
  return (
    <div className="chat-welcome">
      <span className="chat-welcome-icon" aria-hidden="true">
        <MessageCircle size={20} />
      </span>
      <h2>Chat needs an AI model</h2>
      <p className="muted">
        Connect your Claude plan or an API key, or set up Qwen3 8B to run on this computer. Then ask anything while you write.
      </p>
      <button className="btn-primary" onClick={onOpenSettings}>
        Open AI settings
      </button>
    </div>
  );
}
