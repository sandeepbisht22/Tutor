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

  it("keeps a web page shared with a message", async () => {
    const page = { url: "https://example.com/locks", title: "Locks", text: "Locks make threads wait.", selection: true };
    await addChatEntry(db, { noteId, role: "user", content: "Is this right?", page });
    await addChatEntry(db, { noteId, role: "assistant", content: "Mostly." });
    const [question, answer] = await listChat(db, noteId);
    expect(question.page).toEqual(page);
    expect(answer.page).toBeNull();
  });

  it("refuses a shared page that is not a web page, and cuts a very long one", async () => {
    const bad = { url: "javascript:alert(1)", title: "x", text: "x", selection: false };
    await expect(addChatEntry(db, { noteId, role: "user", content: "Q", page: bad })).rejects.toThrow();
    const long = { url: "https://a.com", title: "t".repeat(2000), text: "x".repeat(300_000), selection: false };
    await addChatEntry(db, { noteId, role: "user", content: "Q", page: long });
    const [entry] = await listChat(db, noteId);
    expect(entry.page?.text.length).toBe(200_000);
    expect(entry.page?.title.length).toBe(300);
  });

  it("refuses an unknown role or an empty message", async () => {
    await expect(addChatEntry(db, { noteId, role: "system" as "user", content: "x" })).rejects.toThrow();
    await expect(addChatEntry(db, { noteId, role: "user", content: "   " })).rejects.toThrow();
  });
});
