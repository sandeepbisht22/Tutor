import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/driver";
import { openTestDb } from "../test/nodeDb";
import { addChatEntry, clearChat, listChat } from "./chats";
import { createNote, deleteNote } from "./notes";
import { createTopic } from "./topics";

describe("a note's chat", () => {
  let db: Db;
  let noteId: string;

  beforeEach(async () => {
    db = await openTestDb();
    const topic = await createTopic(db, "Operating systems");
    noteId = (await createNote(db, topic.id, "Concurrency")).id;
  });

  it("keeps messages in the order they were written, even within one millisecond", async () => {
    await addChatEntry(db, { noteId, role: "user", content: "What is a mutex?" }, 1000);
    await addChatEntry(db, { noteId, role: "assistant", content: "A lock.", model: "sonnet · Claude Code" }, 1000);
    await addChatEntry(db, { noteId, role: "user", content: "Thanks" }, 2000);

    const chat = await listChat(db, noteId);
    expect(chat.map((entry) => [entry.role, entry.content, entry.model])).toEqual([
      ["user", "What is a mutex?", null],
      ["assistant", "A lock.", "sonnet · Claude Code"],
      ["user", "Thanks", null],
    ]);
    expect(chat[0]).toMatchObject({ noteId, createdAt: 1000 });
  });

  it("keeps each note's chat apart", async () => {
    const topic = await createTopic(db, "Other");
    const other = await createNote(db, topic.id);
    await addChatEntry(db, { noteId, role: "user", content: "mine" });
    await addChatEntry(db, { noteId: other.id, role: "user", content: "theirs" });
    expect((await listChat(db, noteId)).map((entry) => entry.content)).toEqual(["mine"]);
  });

  it("can be cleared", async () => {
    await addChatEntry(db, { noteId, role: "user", content: "hi" });
    await clearChat(db, noteId);
    expect(await listChat(db, noteId)).toEqual([]);
  });

  it("goes away with its note", async () => {
    await addChatEntry(db, { noteId, role: "user", content: "hi" });
    await deleteNote(db, noteId);
    expect(await db.select(`SELECT id FROM chat_messages`)).toEqual([]);
  });

  it("refuses an unknown role or an empty message", async () => {
    await expect(addChatEntry(db, { noteId, role: "system" as "user", content: "x" })).rejects.toThrow();
    await expect(addChatEntry(db, { noteId, role: "user", content: "   " })).rejects.toThrow();
  });
});
