import type { Db } from "../db/driver";
import type { ChatEntry, ChatRole } from "../domain/types";
import { newId } from "../lib/id";

/** The chat beside each note. */

interface ChatRow {
  id: string;
  note_id: string;
  role: ChatRole;
  content: string;
  model: string | null;
  created_at: number;
}

const ROLES: readonly ChatRole[] = ["user", "assistant"];

export interface NewChatEntry {
  noteId: string;
  role: ChatRole;
  content: string;
  model?: string | null;
}

/** Oldest first. Messages saved in the same millisecond keep the order they were saved in. */
export async function listChat(db: Db, noteId: string): Promise<ChatEntry[]> {
  const rows = await db.select<ChatRow>(
    `SELECT id, note_id, role, content, model, created_at FROM chat_messages
     WHERE note_id = $1 ORDER BY created_at, rowid`,
    [noteId],
  );
  return rows.map(toEntry);
}

export async function addChatEntry(db: Db, input: NewChatEntry, now = Date.now()): Promise<ChatEntry> {
  if (!ROLES.includes(input.role)) throw new Error(`Unknown chat role: ${String(input.role)}`);
  if (input.content.trim() === "") throw new Error("A chat message needs some text.");
  const entry: ChatEntry = {
    id: newId(),
    noteId: input.noteId,
    role: input.role,
    content: input.content,
    model: input.model ?? null,
    createdAt: now,
  };
  await db.execute(
    `INSERT INTO chat_messages (id, note_id, role, content, model, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
    [entry.id, entry.noteId, entry.role, entry.content, entry.model, entry.createdAt],
  );
  return entry;
}

export async function clearChat(db: Db, noteId: string): Promise<void> {
  await db.execute(`DELETE FROM chat_messages WHERE note_id = $1`, [noteId]);
}

function toEntry(row: ChatRow): ChatEntry {
  return {
    id: row.id,
    noteId: row.note_id,
    role: row.role,
    content: row.content,
    model: row.model,
    createdAt: row.created_at,
  };
}
