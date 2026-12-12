import { ArrowUp, Eraser, Link2, MessageSquarePlus, RotateCcw, Square } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { buildChatMessages, chatBudget, modelLabel, type OtherNote } from "../ai/chat";
import type { Db } from "../db/driver";
import type { ChatEntry, ChatSummary, DocNode, NoteRef, SharedPage } from "../domain/types";
import { streamReply } from "../llm/stream";
import { addChatEntry, chatOfNote, continueChat, leaveChat, listChat, listChatsToContinue, otherNotesInChat, startChat } from "../repo/chats";
import { getNote } from "../repo/notes";
import { firstUrl, isLocalAddress, shortAddress } from "../web/address";
import { defaultQuestion } from "../web/browserView";
import { errorText, useApp } from "./app";
import { AttachedPage, Answer, ContinueChat, Markdown, NoModel, PageCard, Welcome, type OpenLink } from "./ChatParts";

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
  /** a web link from an answer or a shared page: opened in the Web pane */
  onOpenLink: OpenLink;
  /** open an address from a message in the Web pane and read it; left out where there is no browser */
  readLink?: (url: string, signal: AbortSignal) => Promise<SharedPage>;
  /** a page from the Web pane's "Ask in chat", to go with the next message */
  offer?: PageOffer | null;
  /** controls at the start of the bar (the pane switch) */
  leading?: ReactNode;
  /** controls at the end of the bar */
  trailing?: ReactNode;
}

/** The answer being written right now. */
interface Pending {
  text: string;
}

/** A page offered to the chat; a new key offers it again. */
export interface PageOffer {
  page: SharedPage;
  key: number;
}

/** A message waiting while the page its address leads to is opened and read. */
interface Reading {
  text: string;
  address: string;
}

/** What the chat pane shows for a note. */
interface LoadedChat {
  /** null until the note's first message, or until it carries on an earlier chat */
  chatId: string | null;
  entries: ChatEntry[];
  /** the other notes this chat is shared with */
  sharedWith: NoteRef[];
  /** earlier chats on other notes, offered while this note's chat is empty */
  earlier: ChatSummary[];
}

async function loadChat(db: Db, noteId: string): Promise<LoadedChat> {
  const chatId = await chatOfNote(db, noteId);
  const entries = chatId ? await listChat(db, chatId) : [];
  const sharedWith = chatId ? await otherNotesInChat(db, noteId) : [];
  const earlier = entries.length === 0 ? (await listChatsToContinue(db)).filter((chat) => chat.id !== chatId) : [];
  return { chatId, entries, sharedWith, earlier };
}

/**
 * The other notes of a shared chat as they read now, for the model: their text
 * when it has room for it, otherwise just their titles. A note that cannot be
 * read goes by its title.
 */
async function readOtherNotes(db: Db, others: NoteRef[], withText: boolean): Promise<OtherNote[]> {
  if (!withText) return others.map((other) => ({ title: other.title }));
  return Promise.all(
    others.map(async (other) => {
      const loaded = await getNote(db, other.id).catch(() => null);
      return loaded ? { title: loaded.title, doc: loaded.doc } : { title: other.title };
    }),
  );
}

const titleOf = (note: NoteRef) => `“${note.title.trim() || "Untitled note"}”`;

/** “Cells”, “Cells” and “Atoms”, or “Cells” and 2 other notes. */
function noteNames(notes: NoteRef[]): string {
  if (notes.length <= 2) return notes.map(titleOf).join(" and ");
  return `${titleOf(notes[0])} and ${notes.length - 1} other notes`;
}

/**
 * Chatting about a note while writing it. The model sees the note as it is at
 * the moment of each question. A chat can be carried on from one note to
 * others: a note without a chat offers the earlier ones.
 */
export function NoteChat(props: Props) {
  const { noteId, topicName, hidden = false, getNote, onAddToNote, onOpenSettings, onOpenLink, readLink, offer, leading, trailing } = props;
  const { db, settings, getProvider } = useApp();
  const [entries, setEntries] = useState<ChatEntry[] | null>(null);
  /** the note's chat, kept outside React state so an answer still being written is saved to it */
  const chatId = useRef<string | null>(null);
  const [sharedWith, setSharedWith] = useState<NoteRef[]>([]);
  const [earlier, setEarlier] = useState<ChatSummary[]>([]);
  /** the student chose a new chat over the earlier ones (asked again next time the note opens) */
  const [freshStart, setFreshStart] = useState(false);
  /** an earlier chat is being carried on here */
  const [joining, setJoining] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [model, setModel] = useState<string | null | undefined>(undefined);
  const [confirmClear, setConfirmClear] = useState(false);
  /** the page that goes with the next message */
  const [attached, setAttached] = useState<SharedPage | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** a message is being sent or answered: set at once, before React shows it, so a double click sends once */
  const busy = useRef(false);
  /** false once the note is closed: nothing new starts after that */
  const alive = useRef(true);
  const partial = useRef("");
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const field = useRef<HTMLTextAreaElement>(null);

  const show = useCallback((loaded: LoadedChat) => {
    chatId.current = loaded.chatId;
    setEntries(loaded.entries);
    setSharedWith(loaded.sharedWith);
    setEarlier(loaded.earlier);
  }, []);

  useEffect(() => {
    let active = true;
    setEntries(null);
    loadChat(db, noteId)
      .then((loaded) => active && show(loaded))
      .catch((problem: unknown) => active && setError(errorText(problem)));
    return () => {
      active = false;
    };
  }, [db, noteId, show]);

  // which model will answer, shown in the bar; null = no AI model available
  useEffect(() => {
    let active = true;
    void getProvider().then((provider) => active && setModel(provider ? modelLabel(provider) : null));
    return () => {
      active = false;
    };
  }, [getProvider, settings.aiMode, settings.cloudProvider, settings.cloudModel]);

  // leaving the note stops an answer that is still being written
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);

  // "Ask in chat" in the Web pane: the page waits in the message box for the question
  useEffect(() => {
    if (!offer) return;
    setAttached(offer.page);
    field.current?.focus();
  }, [offer]);

  // keep the newest message in view, unless the student scrolled up to read
  useEffect(() => {
    const element = scroller.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [entries, pending, error, reading]);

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
      // the note was closed while the question was being saved
      if (!alive.current) return;
      setError(null);
      const chat = chatId.current;
      if (chat === null) return; // a question is always saved to a chat first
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
        const otherNotes = await readOtherNotes(db, sharedWith, budget.otherNotesChars > 0);
        if (run.signal.aborted) return;
        const messages = buildChatMessages({
          context: { topicName, noteTitle: note.title, noteDoc: note.doc, otherNotes },
          history: history.map((entry) => ({ role: entry.role, content: entry.content, page: entry.page })),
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
        const saved = await addChatEntry(db, { chatId: chat, noteId, role: "assistant", content: reply, model: label });
        setEntries((current) => [...(current ?? []), saved]);
      } catch (problem) {
        if (run.signal.aborted) {
          // Stopped: keep what was written so far.
          if (label !== null && partial.current.trim() !== "") {
            const saved = await addChatEntry(db, { chatId: chat, noteId, role: "assistant", content: partial.current, model: label }).catch(
              () => null,
            );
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
    [db, getNote, getProvider, noteId, topicName, sharedWith],
  );

  /** Open an address from a message and read it. Null when the student stopped it. */
  const readFirst = async (url: string, text: string, read: NonNullable<Props["readLink"]>): Promise<SharedPage | null> => {
    const run = new AbortController();
    controller.current = run;
    stick.current = true;
    setReading({ text, address: shortAddress(url) });
    try {
      return await read(url, run.signal);
    } catch {
      if (run.signal.aborted) return null;
      // sent all the same: the AI is told that no text could be read
      return { url, title: "", text: "", selection: false };
    } finally {
      if (controller.current === run) controller.current = null;
      setReading(null);
    }
  };

  const send = async (text: string) => {
    const typed = text.trim();
    const page = attached;
    if ((typed === "" && !page) || pending || reading || entries === null || busy.current) return;
    busy.current = true;
    setDraft("");
    setAttached(null);
    setError(null);
    let shared = page;
    try {
      // an address on this computer or the local network is not opened by itself: what it shows may be private
      const found = !page && readLink ? firstUrl(typed) : null;
      const link = found && !isLocalAddress(found) ? found : null;
      if (link && readLink) shared = await readFirst(link, typed, readLink);
      if (link && shared === null) {
        setDraft(text); // stopped before anything was sent
        return;
      }
      const content = typed || defaultQuestion(shared?.selection ?? false);
      // the first message starts the note's own chat (not continuing an earlier one is choosing a new one)
      const chat = chatId.current ?? (await startChat(db, noteId));
      chatId.current = chat;
      const entry = await addChatEntry(db, { chatId: chat, noteId, role: "user", content, page: shared });
      const history = [...entries, entry];
      setEntries(history);
      await answer(history);
    } catch (problem) {
      // the question was not saved: it goes back in the box, with its page
      setDraft((current) => (current === "" ? text : current));
      setAttached((current) => current ?? shared);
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
    if (pending || reading) controller.current?.abort();
    else void send(draft);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send(draft);
    }
  };

  /** Clear the chat, or for a shared one, leave it to the other notes. Either way this note starts afresh. */
  const clear = async () => {
    setConfirmClear(false);
    if (busy.current) return;
    busy.current = true;
    try {
      await leaveChat(db, noteId);
      show(await loadChat(db, noteId));
      setFreshStart(true);
      setError(null);
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      busy.current = false;
    }
  };

  /** Carry an earlier chat on in this note. */
  const join = async (id: string) => {
    if (busy.current) return;
    busy.current = true;
    setJoining(true);
    setError(null);
    try {
      await continueChat(db, noteId, id);
      stick.current = true;
      show(await loadChat(db, noteId));
      field.current?.focus();
    } catch (problem) {
      setError(errorText(problem));
    } finally {
      busy.current = false;
      setJoining(false);
    }
  };

  const last = entries?.at(-1);
  const canRetry = error !== null && last?.role === "user" && !pending;
  const empty = entries !== null && entries.length === 0 && !pending && !reading;
  const shared = sharedWith.length > 0;
  const asking = empty && earlier.length > 0 && !freshStart;

  return (
    <section className="chat" aria-label="Chat" hidden={hidden}>
      <div className="chat-bar">
        {leading}
        <span className="spacer" />
        {shared && (
          <span className="chat-shared" title={`This chat is shared with ${noteNames(sharedWith)}. What you ask here shows there too.`}>
            <Link2 size={13} aria-hidden="true" />
            <span className="chat-shared-text">
              <span className="chat-shared-lead">Shared with </span>
              {sharedWith.length === 1 ? titleOf(sharedWith[0]) : `${sharedWith.length} notes`}
            </span>
          </span>
        )}
        {model && (
          <span className="chat-model" title="The model that answers. Change it in Settings, AI help.">
            {model}
          </span>
        )}
        {entries !== null && entries.length > 0 && (
          <button
            className="icon-btn"
            aria-label={shared ? "New chat for this note" : "Clear chat"}
            title={shared ? "New chat for this note" : "Clear chat"}
            aria-expanded={confirmClear}
            disabled={pending !== null || reading !== null}
            onClick={() => setConfirmClear(!confirmClear)}
          >
            {shared ? <MessageSquarePlus size={15} /> : <Eraser size={15} />}
          </button>
        )}
        {trailing}
      </div>

      {/* under the bar, where a narrow chat still has room to say what happens */}
      {confirmClear && (
        <div className="chat-confirm" role="group" aria-label={shared ? "New chat for this note" : "Clear chat"}>
          <p>
            {shared
              ? `Start a new chat for this note? This one stays with ${noteNames(sharedWith)}.`
              : "Clear this chat? Its messages are deleted."}
          </p>
          <span className="chat-confirm-actions">
            <button className={shared ? "btn-primary" : "btn-danger"} onClick={() => void clear()}>
              {shared ? "New chat" : "Clear"}
            </button>
            <button className="btn-quiet" onClick={() => setConfirmClear(false)}>
              Keep it
            </button>
          </span>
        </div>
      )}

      <div className="chat-scroll" ref={scroller} onScroll={onScroll}>
        <div className="chat-thread">
          {empty && model === null ? (
            <NoModel onOpenSettings={onOpenSettings} />
          ) : asking ? (
            <ContinueChat
              chats={earlier}
              busy={joining}
              onContinue={(id) => void join(id)}
              onStartNew={() => {
                setFreshStart(true);
                field.current?.focus();
              }}
            />
          ) : empty ? (
            <Welcome topicName={topicName} noteTitle={getNote().title} onPick={(text) => void send(text)} />
          ) : (
            entries?.map((entry) =>
              entry.role === "user" ? (
                <div key={entry.id} className="chat-turn">
                  {entry.page && <PageCard page={entry.page} onOpenLink={onOpenLink} />}
                  <div className="chat-msg is-user">{entry.content}</div>
                </div>
              ) : (
                <Answer key={entry.id} entry={entry} onAddToNote={onAddToNote} onOpenLink={onOpenLink} />
              ),
            )
          )}

          {reading && (
            <>
              <div className="chat-turn">
                <div className="chat-msg is-user">{reading.text}</div>
              </div>
              <p className="chat-thinking" role="status">
                Reading {reading.address}
                <span className="chat-dots" aria-hidden="true" />
              </p>
            </>
          )}

          {pending && (
            <div className="chat-msg is-assistant" aria-live="polite">
              {pending.text === "" ? (
                <p className="chat-thinking">
                  Thinking<span className="chat-dots" aria-hidden="true" />
                </p>
              ) : (
                <Markdown text={pending.text} streaming onOpenLink={onOpenLink} />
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
          {attached && <AttachedPage page={attached} onRemove={() => setAttached(null)} />}
          <textarea
            ref={field}
            rows={1}
            value={draft}
            placeholder={attached ? "Ask about this page…" : topicName ? `Ask about ${topicName}…` : "Ask anything…"}
            aria-label="Message"
            disabled={model === null}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
          />
          {pending || reading ? (
            <button type="submit" className="chat-send is-stop" aria-label="Stop" title="Stop">
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" className="chat-send" aria-label="Send" title="Send" disabled={(draft.trim() === "" && !attached) || entries === null}>
              <ArrowUp size={16} />
            </button>
          )}
        </div>
        <p className="chat-hint">Enter to send, Shift+Enter for a new line</p>
      </form>
    </section>
  );
}
