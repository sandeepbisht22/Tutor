import type { Db } from "../db/driver";
import type { ChatEntry, ChatRole, SharedPage } from "../domain/types";
import { newId } from "../lib/id";
import { isWebUrl } from "../web/address";

/** The chat beside each note. */

interface ChatRow {
  id: string;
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

export interface NewChatEntry {
  noteId: string;
  role: ChatRole;
  content: string;
  model?: string | null;
  page?: SharedPage | null;
}

/** Oldest first. Messages saved in the same millisecond keep the order they were saved in. */
export async function listChat(db: Db, noteId: string): Promise<ChatEntry[]> {
  const rows = await db.select<ChatRow>(
    `SELECT id, note_id, role, content, model, page_url, page_title, page_text, page_selection, created_at FROM chat_messages
     WHERE note_id = $1 ORDER BY created_at, rowid`,
    [noteId],
  );
  return rows.map(toEntry);
}

export async function addChatEntry(db: Db, input: NewChatEntry, now = Date.now()): Promise<ChatEntry> {
  if (!ROLES.includes(input.role)) throw new Error(`Unknown chat role: ${String(input.role)}`);
  if (input.content.trim() === "") throw new Error("A chat message needs some text.");
  const page = input.page ? checkedPage(input.page) : null;
  const entry: ChatEntry = {
    id: newId(),
    noteId: input.noteId,
    role: input.role,
    content: input.content,
    model: input.model ?? null,
    page,
    createdAt: now,
  };
  await db.execute(
    `INSERT INTO chat_messages (id, note_id, role, content, model, page_url, page_title, page_text, page_selection, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      entry.id,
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

export async function clearChat(db: Db, noteId: string): Promise<void> {
  await db.execute(`DELETE FROM chat_messages WHERE note_id = $1`, [noteId]);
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
