import type { Db } from "../db/driver";
import type { ChatEntry, ChatNote, ChatRole, ChatSummary, NoteRef, SharedPage } from "../domain/types";
import { newId } from "../lib/id";
import { isWebUrl } from "../web/address";

/**
 * Chats beside notes. A note has at most one chat, and a chat can be carried
 * on from one note to others, so several notes can share it.
 *
 * Every message is owned by a note that is in its chat (the one it was written
 * on, at first). The database deletes a note's messages with the note, so
 * before a note leaves a chat, tidyChats hands its messages to a note that
 * stays; a chat no note is left in is deleted.
 */

interface ChatRow {
  id: string;
  chat_id: string;
  note_id: string;
  role: ChatRole;
  content: string;
  model: string | null;
  page_url: string | null;
  page_title: string | null;
  page_text: string | null;
  page_selection: number;
  created_at: number;
}

const ROLES: readonly ChatRole[] = ["user", "assistant"];
/** More than any model is sent (see chatBudget), so a stored page never needs to be read again. */
const PAGE_TEXT_MAX = 200_000;
const PAGE_TITLE_MAX = 300;
/** Enough of the first question to recognise a chat by. */
const QUESTION_PREVIEW = 160;

export interface NewChatEntry {
  chatId: string;
  /** the note it is written on */
  noteId: string;
  role: ChatRole;
  content: string;
  model?: string | null;
  page?: SharedPage | null;
}

/** The chat a note shows, or null when it has none yet. */
export async function chatOfNote(db: Db, noteId: string): Promise<string | null> {
  const rows = await db.select<{ chat_id: string | null }>(`SELECT chat_id FROM notes WHERE id = $1`, [noteId]);
  return rows[0]?.chat_id ?? null;
}

/** The note's chat, started now if it has none. */
export async function startChat(db: Db, noteId: string, now = Date.now()): Promise<string> {
  const current = await chatOfNote(db, noteId);
  if (current) return current;
  const id = newId();
  await db.execute(`INSERT INTO chats (id, created_at) VALUES ($1, $2)`, [id, now]);
  await db.execute(`UPDATE notes SET chat_id = $1 WHERE id = $2`, [id, noteId]);
  return id;
}

/**
 * A chat is the chat of `noteId`'s topic when another note of that same topic
 * (that exact sub-topic, not its parent or siblings) is in it.
 */
const IN_NOTES_TOPIC = `EXISTS (SELECT 1 FROM notes n JOIN notes me ON me.id = $1
                                 WHERE n.chat_id = c.id AND n.topic_id = me.topic_id AND n.id <> me.id)`;

/**
 * Carry an earlier chat on in this note. Only a chat from the note's own
 * sub-topic can be, and not when the note already has messages of its own.
 */
export async function continueChat(db: Db, noteId: string, chatId: string): Promise<void> {
  const current = await chatOfNote(db, noteId);
  if (current === chatId) return;
  if (current && (await countMessages(db, current)) > 0) throw new Error("This note already has a chat.");
  const found = await db.select<{ id: string; here: number }>(`SELECT c.id, ${IN_NOTES_TOPIC} AS here FROM chats c WHERE c.id = $2`, [
    noteId,
    chatId,
  ]);
  if (found.length === 0) throw new Error("That chat no longer exists.");
  if (Number(found[0].here) === 0) throw new Error("Only a chat from this note's own topic can be carried on here.");
  await db.execute(`UPDATE notes SET chat_id = $1 WHERE id = $2`, [chatId, noteId]);
  await tidyChats(db);
}

/**
 * The note stops showing its chat. A chat shared with other notes stays with
 * them, messages written on this note included; a chat only this note had is deleted.
 */
export async function leaveChat(db: Db, noteId: string): Promise<void> {
  await db.execute(`UPDATE notes SET chat_id = NULL WHERE id = $1`, [noteId]);
  await tidyChats(db);
}

/** The other notes that share this note's chat, most recently edited first. */
export async function otherNotesInChat(db: Db, noteId: string): Promise<NoteRef[]> {
  const rows = await db.select<{ id: string; topic_id: string; title: string; updated_at: number }>(
    `SELECT o.id, o.topic_id, o.title, o.updated_at
       FROM notes n JOIN notes o ON o.chat_id = n.chat_id AND o.id <> n.id
      WHERE n.id = $1
      ORDER BY o.updated_at DESC, o.id`,
    [noteId],
  );
  return rows.map((row) => ({ id: row.id, topicId: row.topic_id, title: row.title, updatedAt: row.updated_at }));
}

/**
 * The chats this note can carry on: those of other notes in its own sub-topic,
 * with at least one message, newest first, each with the notes it belongs to.
 */
export async function listChatsToContinue(db: Db, noteId: string, limit = 30): Promise<ChatSummary[]> {
  const chats = await db.select<{ id: string; messages: number; last_at: number; first_question: string | null }>(
    `SELECT c.id, COUNT(m.id) AS messages, MAX(m.created_at) AS last_at,
            (SELECT substr(f.content, 1, ${QUESTION_PREVIEW}) FROM chat_messages f
              WHERE f.chat_id = c.id AND f.role = 'user'
              ORDER BY f.created_at, f.rowid LIMIT 1) AS first_question
       FROM chats c JOIN chat_messages m ON m.chat_id = c.id
      WHERE ${IN_NOTES_TOPIC}
        AND c.id IS NOT (SELECT chat_id FROM notes WHERE id = $1)
      GROUP BY c.id
      ORDER BY last_at DESC, c.id
      LIMIT $2`,
    [noteId, limit],
  );
  if (chats.length === 0) return [];

  const notes = await db.select<{ id: string; title: string; chat_id: string }>(
    `SELECT id, title, chat_id FROM notes WHERE chat_id IS NOT NULL ORDER BY updated_at DESC, id`,
  );
  const byChat = new Map<string, ChatNote[]>();
  for (const note of notes) {
    byChat.set(note.chat_id, [...(byChat.get(note.chat_id) ?? []), { id: note.id, title: note.title }]);
  }
  return chats.map((chat) => ({
    id: chat.id,
    notes: byChat.get(chat.id) ?? [],
    messageCount: Number(chat.messages),
    lastAt: Number(chat.last_at),
    firstQuestion: (chat.first_question ?? "").trim(),
  }));
}

/** Oldest first. Messages saved in the same millisecond keep the order they were saved in. */
export async function listChat(db: Db, chatId: string): Promise<ChatEntry[]> {
  const rows = await db.select<ChatRow>(
    `SELECT id, chat_id, note_id, role, content, model, page_url, page_title, page_text, page_selection, created_at FROM chat_messages
     WHERE chat_id = $1 ORDER BY created_at, rowid`,
    [chatId],
  );
  return rows.map(toEntry);
}

export async function addChatEntry(db: Db, input: NewChatEntry, now = Date.now()): Promise<ChatEntry> {
  if (!ROLES.includes(input.role)) throw new Error(`Unknown chat role: ${String(input.role)}`);
  if (input.content.trim() === "") throw new Error("A chat message needs some text.");
  const page = input.page ? checkedPage(input.page) : null;
  const entry: ChatEntry = {
    id: newId(),
    chatId: input.chatId,
    noteId: input.noteId,
    role: input.role,
    content: input.content,
    model: input.model ?? null,
    page,
    createdAt: now,
  };
  await db.execute(
    `INSERT INTO chat_messages (id, chat_id, note_id, role, content, model, page_url, page_title, page_text, page_selection, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      entry.id,
      entry.chatId,
      entry.noteId,
      entry.role,
      entry.content,
      entry.model,
      page?.url ?? null,
      page?.title ?? null,
      page?.text ?? null,
      page?.selection ? 1 : 0,
      entry.createdAt,
    ],
  );
  return entry;
}

/**
 * Put chats right after notes left them (or before notes are deleted):
 * a message whose note is no longer in its chat moves to a note that is, and
 * a chat no note is in any more is deleted with its messages.
 */
export async function tidyChats(db: Db): Promise<void> {
  await db.execute(
    `UPDATE chat_messages
        SET note_id = (SELECT n.id FROM notes n WHERE n.chat_id = chat_messages.chat_id ORDER BY n.updated_at DESC, n.id LIMIT 1)
      WHERE chat_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.id = chat_messages.note_id AND n.chat_id = chat_messages.chat_id)
        AND EXISTS (SELECT 1 FROM notes n WHERE n.chat_id = chat_messages.chat_id)`,
  );
  await db.execute(
    `DELETE FROM chat_messages
      WHERE chat_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.chat_id = chat_messages.chat_id)`,
  );
  await db.execute(`DELETE FROM chats WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.chat_id = chats.id)`);
}

async function countMessages(db: Db, chatId: string): Promise<number> {
  const rows = await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM chat_messages WHERE chat_id = $1`, [chatId]);
  return Number(rows[0]?.n ?? 0);
}

function checkedPage(page: SharedPage): SharedPage {
  if (!isWebUrl(page.url)) throw new Error("Only web pages can be shared in the chat.");
  return {
    url: page.url,
    title: page.title.slice(0, PAGE_TITLE_MAX),
    text: page.text.slice(0, PAGE_TEXT_MAX),
    selection: page.selection,
  };
}

function toEntry(row: ChatRow): ChatEntry {
  return {
    id: row.id,
    chatId: row.chat_id,
    noteId: row.note_id,
    role: row.role,
    content: row.content,
    model: row.model,
    page:
      row.page_url === null
        ? null
        : { url: row.page_url, title: row.page_title ?? "", text: row.page_text ?? "", selection: Number(row.page_selection) === 1 },
    createdAt: row.created_at,
  };
}
