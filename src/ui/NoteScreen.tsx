import Placeholder from "@tiptap/extension-placeholder";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Check, LoaderCircle, PanelRightClose, PanelRightOpen, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { DocNode, Note, NoteRef, SharedPage } from "../domain/types";
import { browserAvailable } from "../platform";
import { otherNotesInChat } from "../repo/chats";
import { getNote, saveNote, setSuggestQuestions } from "../repo/notes";
import { openAndRead, openPage } from "../web/browser";
import { errorText, useApp } from "./app";
import { BlockId, currentBlock, isBlockIdSync, syncBlockIds, type CurrentBlock } from "./blockId";
import { Figure } from "./figure";
import { useStoredFlag } from "./hooks";
import { importImage } from "./images";
import { markdownToNoteHtml } from "./markdown";
import { NoteChat, type PageOffer } from "./NoteChat";
import type { Pane } from "./notePanes";
import { NoteQuestions } from "./NoteQuestions";
import { insertionRange, Toolbar } from "./NoteToolbar";
import { PaneDivider, PaneSwitch } from "./PaneControls";
import { SlashMenu } from "./SlashMenu";
import { usePanes } from "./usePanes";
import { WebPane } from "./WebPane";

interface Props {
  noteId: string;
  /** the topic the note belongs to, for the chat */
  topicName: string;
  /** called after the note was saved for the last time, when the screen closes */
  onLeave(noteId: string): void;
  /** ask the AI for suggestions now */
  onSuggest(noteId: string): void;
  onDelete(): void;
  onOpenSettings(): void;
}

const SAVE_DELAY = 600;
const PANEL_KEY = "tutor.note-questions-shown";
const DIVIDER_LABEL: Record<Pane, string> = { chat: "Chat width", web: "Web width", note: "Note width" };

export function NoteScreen(props: Props) {
  const { db } = useApp();
  const [note, setNote] = useState<Note | null>(null);

  useEffect(() => {
    let active = true;
    void getNote(db, props.noteId).then((loaded) => active && setNote(loaded));
    return () => {
      active = false;
    };
  }, [db, props.noteId]);

  if (!note) return null;
  return <LoadedNote {...props} note={note} />;
}

function LoadedNote({ note, topicName, onLeave, onSuggest, onDelete, onOpenSettings }: Props & { note: Note }) {
  const { db, changed } = useApp();
  const [title, setTitle] = useState(note.title);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");
  const [savedAt, setSavedAt] = useState(0);
  /** the question asked before deleting the note, while it is asked */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [panelOpen, showPanel] = useStoredFlag(PANEL_KEY, false);
  const [suggestOn, setSuggestOn] = useState(note.suggestQuestions);
  /** goes above 0 when "/question" asks the panel to open a new question form */
  const [askToken, setAskToken] = useState(0);
  /** a page from the Web pane on its way to the chat */
  const [offer, setOffer] = useState<PageOffer | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const panes = usePanes(layout, panelOpen);
  const { show } = panes;
  /** the student has been in the note's text, so its cursor is where answers go */
  const touched = useRef(false);

  // The latest content, kept outside React state so a save can run when the screen closes.
  const latest = useRef<{ title: string; doc: DocNode }>({ title: note.title, doc: note.doc });
  const dirty = useRef(false);
  const edited = useRef(false);
  const deleted = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const leave = useRef(onLeave);
  leave.current = onLeave;

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    if (!dirty.current || deleted.current) return saving.current;
    dirty.current = false;
    const snapshot = { ...latest.current };
    setSaveState("saving");
    saving.current = saving.current
      .then(() => saveNote(db, note.id, snapshot))
      .then(() => {
        setSaveState(dirty.current ? "saving" : "saved");
        setSavedAt(Date.now());
      })
      .catch(() => setSaveState("error"));
    return saving.current;
  }, [db, note.id]);

  const scheduleSave = useCallback(() => {
    dirty.current = true;
    edited.current = true;
    setSaveState("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY);
  }, [flush]);

  const editor = useEditor({
    extensions: [StarterKit, BlockId, Figure, Placeholder.configure({ placeholder: "Write what you are learning. Type / for headings, lists, images and questions." })],
    content: note.doc,
    editorProps: {
      // images pasted or dropped into the note are stored with it
      handlePaste: (_view, event) => takeImages(event.clipboardData?.files),
      handleDrop: (_view, event) => takeImages((event as DragEvent).dataTransfer?.files),
    },
    onFocus() {
      touched.current = true;
    },
    onUpdate({ editor: instance, transaction }) {
      if (isBlockIdSync(transaction)) {
        latest.current.doc = instance.getJSON() as DocNode;
        return;
      }
      latest.current.doc = syncBlockIds(instance).doc;
      scheduleSave();
    },
  });
  const editorRef = useRef<Editor | null>(null);
  editorRef.current = editor;

  const insertImage = useCallback(
    async (file: Blob) => {
      try {
        setProblem(null);
        const image = await importImage(db, note.id, file);
        editorRef.current
          ?.chain()
          .focus()
          .insertContent({
            type: "figure",
            attrs: { imageId: image.id, width: image.width, height: image.height, description: "", annotations: [] },
          })
          .run();
      } catch (error) {
        setProblem(errorText(error));
      }
    },
    [db, note.id],
  );

  function takeImages(files: FileList | null | undefined): boolean {
    const images = [...(files ?? [])].filter((file) => file.type.startsWith("image/"));
    if (images.length === 0) return false;
    void (async () => {
      for (const file of images) await insertImage(file);
    })();
    return true;
  }

  // When the screen closes: save what is pending, tell other screens, and let
  // the AI look at the note if it was edited.
  useEffect(
    () => () => {
      void flush().then(() => {
        if (deleted.current) return;
        changed();
        if (edited.current) leave.current(note.id);
      });
    },
    [changed, flush, note.id],
  );

  const getCurrentBlock = useCallback((): CurrentBlock | null => (editor ? currentBlock(editor) : null), [editor]);
  const getDoc = useCallback(() => latest.current.doc, []);
  const getNoteForChat = useCallback(() => ({ title: latest.current.title, doc: latest.current.doc }), []);

  /** Put a chat answer into the note: after the paragraph being written, or at the end. */
  const addToNote = useCallback((markdown: string) => {
    const instance = editorRef.current;
    if (!instance) return;
    const range = insertionRange(instance, touched.current);
    instance.chain().insertContentAt(range, markdownToNoteHtml(markdown)).scrollIntoView().run();
    touched.current = true; // the next answer goes after this one
  }, []);

  /** Let the AI write questions from this note, or stop it. Shown at once, put back if saving fails. */
  const switchSuggestions = useCallback(
    async (on: boolean) => {
      setSuggestOn(on);
      try {
        await setSuggestQuestions(db, note.id, on);
      } catch (error) {
        setSuggestOn(!on);
        throw error;
      }
      // switched on: when the note closes, the AI reads it, as after an edit
      if (on) edited.current = true;
    },
    [db, note.id],
  );

  /** Ask before deleting. A chat shared with other notes is not deleted, so the question says so. */
  const askToDelete = async () => {
    let others: NoteRef[] = [];
    try {
      others = await otherNotesInChat(db, note.id);
    } catch {
      // the plain question is still right about the note and its questions
    }
    const names = others.map((other) => `“${other.title.trim() || "Untitled note"}”`);
    const keeps = names.length === 1 ? names[0] : `${names.length} other notes`;
    setConfirmDelete(others.length > 0 ? `Delete this note and its questions? Its chat stays with ${keeps}.` : "Delete this note, its questions and its chat?");
  };

  const togglePanel = () => showPanel(!panelOpen);
  const askQuestion = () => {
    showPanel(true);
    setAskToken((n) => n + 1);
  };

  /** A web link from the chat opens in the Web pane (in the browser preview, in a new tab). */
  const openLink = useCallback(
    (url: string) => {
      if (!browserAvailable) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      show("web");
      // a page that cannot be opened says why in the Web pane
      void openPage(url).catch(() => undefined);
    },
    [show],
  );
  /** An address in a chat message: shown in the Web pane, and read for the chat. */
  const readLink = useCallback(
    (url: string, signal: AbortSignal) => {
      show("web");
      return openAndRead(url, signal);
    },
    [show],
  );
  const askInChat = useCallback(
    (page: SharedPage) => {
      show("chat");
      setOffer({ page, key: Date.now() });
    },
    [show],
  );

  const { order, shown } = panes;
  const last = order[order.length - 1];
  /** the pane switch starts the first pane's bar; Questions ends the note's bar, or the last pane's */
  const switcher = (pane: Pane) => (pane === order[0] ? <PaneSwitch shown={shown} onToggle={panes.toggle} /> : null);
  const questionsButton = (
    <button className={`btn${panelOpen ? " is-on" : ""}`} aria-expanded={panelOpen} onClick={togglePanel}>
      {panelOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
      Questions
    </button>
  );
  const questionsFor = (pane: Pane) => (pane === (shown.note ? "note" : last) ? questionsButton : null);
  const dividerAfter = (pane: Pane): ReactNode => {
    const index = order.indexOf(pane);
    if (index < 0 || index >= order.length - 1) return null;
    return (
      <PaneDivider
        label={DIVIDER_LABEL[pane]}
        width={panes.layout?.sizes[index] ?? 0}
        onDrag={(x) => panes.drag(index, x)}
        onStep={(direction) => panes.step(index, direction)}
        onReset={() => panes.reset(index)}
      />
    );
  };

  return (
    <div className="note">
      <div
        ref={layout}
        className="note-layout"
        style={panes.layout ? ({ "--pane-columns": panes.layout.columns } as CSSProperties) : undefined}
      >
        {/* The chat and the note stay mounted when hidden: an answer keeps coming, and the note keeps its place. */}
        <NoteChat
          noteId={note.id}
          topicName={topicName}
          hidden={!shown.chat}
          getNote={getNoteForChat}
          onAddToNote={addToNote}
          onOpenSettings={onOpenSettings}
          onOpenLink={openLink}
          readLink={browserAvailable ? readLink : undefined}
          offer={offer}
          leading={switcher("chat")}
          trailing={questionsFor("chat")}
        />
        {dividerAfter("chat")}

        {/* once the panes are measured, so the browser is never put in a passing place */}
        {shown.web && panes.layout && (
          <>
            <WebPane subject={title.trim() || topicName} leading={switcher("web")} trailing={questionsFor("web")} onAsk={askInChat} />
            {dividerAfter("web")}
          </>
        )}

        <div className="note-main" hidden={!shown.note}>
          <div className="note-bar">
            {switcher("note")}
            {editor && <Toolbar editor={editor} onImage={() => fileInput.current?.click()} />}
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void insertImage(file);
              }}
            />
            <span className="spacer" />
            <span className={`save-state is-${saveState}`} aria-live="polite">
              {saveState === "saving" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : saveState === "saved" ? <Check size={13} aria-hidden="true" /> : null}
              {saveState === "saving" ? "Saving…" : saveState === "error" ? "Could not save" : "Saved"}
            </span>
            {confirmDelete !== null ? (
              <span className="inline-confirm">
                <span className="inline-confirm-text" title={confirmDelete}>
                  {confirmDelete}
                </span>
                <button
                  className="btn-danger"
                  onClick={() => {
                    deleted.current = true;
                    onDelete();
                  }}
                >
                  Delete note
                </button>
                <button className="btn-quiet" onClick={() => setConfirmDelete(null)}>
                  Keep it
                </button>
              </span>
            ) : (
              <>
                <button className="icon-btn" aria-label="Delete note" title="Delete note" onClick={() => void askToDelete()}>
                  <Trash2 size={15} />
                </button>
                {questionsButton}
              </>
            )}
          </div>

          {problem && (
            <p className="form-error note-problem" role="alert">
              {problem}
            </p>
          )}

          <div className="note-page">
            <div className="note-sheet">
              <input
                className="note-title"
                aria-label="Note title"
                placeholder="Untitled note"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  latest.current.title = event.target.value;
                  scheduleSave();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    editor?.commands.focus("start");
                  }
                }}
              />
              <EditorContent editor={editor} className="note-body" />
              {editor && <SlashMenu editor={editor} onImage={() => fileInput.current?.click()} onQuestion={askQuestion} />}
            </div>
          </div>
        </div>

        {panelOpen && (
          <NoteQuestions
            overlay={!panes.layout?.panelColumn}
            noteId={note.id}
            topicId={note.topicId}
            savedAt={savedAt}
            getCurrentBlock={getCurrentBlock}
            getDoc={getDoc}
            flushNote={flush}
            askToken={askToken}
            onAskHandled={() => setAskToken(0)}
            suggestOn={suggestOn}
            onSuggestOnChange={switchSuggestions}
            onSuggest={() => {
              edited.current = false; // the request below covers what "leave" would have asked for
              void flush().then(() => onSuggest(note.id));
            }}
          />
        )}
      </div>
    </div>
  );
}
