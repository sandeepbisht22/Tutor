import { ArrowUp, Check, Copy, Eraser, FilePlus2, MessageCircle, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { buildChatMessages, chatBudget, modelLabel } from "../ai/chat";
import type { ChatEntry, DocNode } from "../domain/types";
import { streamReply } from "../llm/stream";
import { addChatEntry, clearChat, listChat } from "../repo/chats";
import { errorText, useApp } from "./app";
import { markdownToHtml } from "./markdown";

interface Props {
  noteId: string;
  topicName: string;
  /** kept mounted but not shown, so an answer being written carries on */
  hidden?: boolean;
  /** the note as it reads right now, unsaved typing included */
  getNote(): { title: string; doc: DocNode };
  /** put an answer into the note */
  onAddToNote(markdown: string): void;
  onOpenSettings(): void;
  /** controls at the start of the bar (the Chat / Note / Both switch) */
  leading?: ReactNode;
  /** controls at the end of the bar */
  trailing?: ReactNode;
}

/** The answer being written right now. */
interface Pending {
  text: string;
}

/**
 * Chatting about a note while writing it. The model sees the note as it is at
 * the moment of each question, and every exchange is kept with the note.
 */
export function NoteChat({ noteId, topicName, hidden = false, getNote, onAddToNote, onOpenSettings, leading, trailing }: Props) {
  const { db, settings, getProvider } = useApp();
  const [entries, setEntries] = useState<ChatEntry[] | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [model, setModel] = useState<string | null | undefined>(undefined);
  const [confirmClear, setConfirmClear] = useState(false);
  const controller = useRef<AbortController | null>(null);
  /** a message is being sent or answered: set at once, before React shows it, so a double click sends once */
  const busy = useRef(false);
  const partial = useRef("");
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const field = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let active = true;
    setEntries(null);
    listChat(db, noteId)
      .then((loaded) => active && setEntries(loaded))
      .catch((problem: unknown) => active && setError(errorText(problem)));
    return () => {
      active = false;
    };
  }, [db, noteId]);

  // which model will answer, shown in the bar; null = no AI model available
  useEffect(() => {
    let active = true;
    void getProvider().then((provider) => active && setModel(provider ? modelLabel(provider) : null));
    return () => {
      active = false;
    };
  }, [getProvider, settings.aiMode, settings.cloudProvider, settings.cloudModel]);

  // leaving the note stops an answer that is still being written
  useEffect(() => () => controller.current?.abort(), []);

  // keep the newest message in view, unless the student scrolled up to read
  useEffect(() => {
    const element = scroller.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [entries, pending, error]);

  // the message box grows with what is typed, up to a limit (then it scrolls)
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [draft]);

  const onScroll = () => {
    const element = scroller.current;
    if (element) stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48;
  };

  const answer = useCallback(
    async (history: ChatEntry[]) => {
      setError(null);
      // made before anything is awaited, so leaving the note always stops this answer
      const run = new AbortController();
      controller.current = run;
      let label: string | null = null;
      try {
        const provider = await getProvider();
        if (!provider) setModel(null);
        if (!provider || run.signal.aborted) return;
        label = modelLabel(provider);
        setModel(label);
        partial.current = "";
        stick.current = true;
        setPending({ text: "" });
        const note = getNote();
        const budget = chatBudget(provider.kind);
        const messages = buildChatMessages({
          context: { topicName, noteTitle: note.title, noteDoc: note.doc },
          history: history.map((entry) => ({ role: entry.role, content: entry.content })),
          budget,
        });
        const reply = await streamReply(provider, messages, {
          maxTokens: budget.maxTokens,
          signal: run.signal,
          onUpdate: (text) => {
            partial.current = text;
            setPending({ text });
          },
        });
        const saved = await addChatEntry(db, { noteId, role: "assistant", content: reply, model: label });
        setEntries((current) => [...(current ?? []), saved]);
      } catch (problem) {
        if (run.signal.aborted) {
          // Stopped: keep what was written so far.
          if (label !== null && partial.current.trim() !== "") {
            const saved = await addChatEntry(db, { noteId, role: "assistant", content: partial.current, model: label }).catch(() => null);
            if (saved) setEntries((current) => [...(current ?? []), saved]);
          }
        } else {
          setError(errorText(problem));
        }
      } finally {
        if (controller.current === run) controller.current = null;
        setPending(null);
      }
    },
    [db, getNote, getProvider, noteId, topicName],
  );

  const send = async (text: string) => {
    const content = text.trim();
    if (content === "" || pending || entries === null || busy.current) return;
    busy.current = true;
    setDraft("");
    try {
      const entry = await addChatEntry(db, { noteId, role: "user", content });
      const history = [...entries, entry];
      setEntries(history);
      await answer(history);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      busy.current = false;
    }
  };

  const retry = async () => {
    if (entries === null || busy.current) return;
    busy.current = true;
    try {
      await answer(entries);
    } finally {
      busy.current = false;
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (pending) controller.current?.abort();
    else void send(draft);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(draft);
    }
  };

  const clear = async () => {
    setConfirmClear(false);
    try {
      await clearChat(db, noteId);
      setEntries([]);
      setError(null);
    } catch (problem) {
      setError(errorText(problem));
    }
  };

  const last = entries?.at(-1);
  const canRetry = error !== null && last?.role === "user" && !pending;
  const empty = entries !== null && entries.length === 0 && !pending;

  return (
    <section className="chat" aria-label="Chat" hidden={hidden}>
      <div className="chat-bar">
        {leading}
        <span className="spacer" />
        {model && (
          <span className="chat-model" title="The model that answers. Change it in Settings, AI help.">
            {model}
          </span>
        )}
        {confirmClear ? (
          <span className="inline-confirm">
            Clear this chat?
            <button className="btn-danger" onClick={() => void clear()}>
              Clear
            </button>
            <button className="btn-quiet" onClick={() => setConfirmClear(false)}>
              Keep it
            </button>
          </span>
        ) : (
          entries !== null &&
          entries.length > 0 && (
            <button className="icon-btn" aria-label="Clear chat" title="Clear chat" disabled={pending !== null} onClick={() => setConfirmClear(true)}>
              <Eraser size={15} />
            </button>
          )
        )}
        {trailing}
      </div>

      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div className="chat-thread">
          {empty && model === null ? (
            <NoModel onOpenSettings={onOpenSettings} />
          ) : empty ? (
            <Welcome topicName={topicName} noteTitle={getNote().title} onPick={(text) => void send(text)} />
          ) : (
            entries?.map((entry) =>
              entry.role === "user" ? (
                <div key={entry.id} className="chat-msg is-user">
                  {entry.content}
                </div>
              ) : (
                <Answer key={entry.id} entry={entry} onAddToNote={onAddToNote} />
              ),
            )
          )}

          {pending && (
            <div className="chat-msg is-assistant" aria-live="polite">
              {pending.text === "" ? (
                <p className="chat-thinking">
                  Thinking<span className="chat-dots" aria-hidden="true" />
                </p>
              ) : (
                <Markdown text={pending.text} streaming />
              )}
            </div>
          )}

          {!empty && model === null && !pending && (
            <div className="chat-error" role="status">
              <p>No AI model is available right now, so new questions cannot be answered.</p>
              <button className="btn-quiet" onClick={onOpenSettings}>
                Open AI settings
              </button>
            </div>
          )}

          {error && (
            <div className="chat-error" role="alert">
              <p>{error}</p>
              {canRetry && last && (
                <button className="btn-quiet" onClick={() => void retry()}>
                  <RotateCcw size={14} />
                  Try again
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <form className="chat-composer" onSubmit={onSubmit}>
        <div className="chat-field">
          <textarea
            ref={field}
            rows={1}
            value={draft}
            placeholder={topicName ? `Ask about ${topicName}…` : "Ask anything…"}
            aria-label="Message"
            disabled={model === null}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {pending ? (
            <button type="submit" className="chat-send is-stop" aria-label="Stop" title="Stop">
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" className="chat-send" aria-label="Send" title="Send" disabled={draft.trim() === "" || entries === null}>
              <ArrowUp size={16} />
            </button>
          )}
        </div>
        <p className="chat-hint">Enter to send, Shift+Enter for a new line</p>
      </form>
    </section>
  );
}

function Answer({ entry, onAddToNote }: { entry: ChatEntry; onAddToNote(markdown: string): void }) {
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
      <Markdown text={entry.content} />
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

function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const html = useMemo(() => markdownToHtml(text), [text]);
  // Links would replace Tutor in its own window, so they only show where they lead.
  const stayHere = (event: MouseEvent) => {
    if ((event.target as HTMLElement).closest("a")) event.preventDefault();
  };
  return <div className={`chat-md${streaming ? " is-streaming" : ""}`} onClick={stayHere} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Welcome({ topicName, noteTitle, onPick }: { topicName: string; noteTitle: string; onPick(text: string): void }) {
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

function NoModel({ onOpenSettings }: { onOpenSettings(): void }) {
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
