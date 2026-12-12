import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../db/driver";
import { openTestDb } from "../test/nodeDb";
import {
  addChatEntry,
  chatOfNote,
  continueChat,
  leaveChat,
  listChat,
  listChatsToContinue,
  otherNotesInChat,
  startChat,
} from "./chats";
import { createNote, deleteNote } from "./notes";
import { createTopic, deleteTopic } from "./topics";

let db: Db;
let topicId: string;
let noteId: string;

beforeEach(async () => {
  db = await openTestDb();
  topicId = (await createTopic(db, "Operating systems")).id;
  noteId = (await createNote(db, topicId, "Concurrency")).id;
});

/** Start the note's chat (if it has none) and add a message to it. */
async function say(note: string, content: string, at?: number) {
  const chatId = await startChat(db, note);
  return addChatEntry(db, { chatId, noteId: note, role: "user", content }, at);
}

const contents = async (note: string) => {
  const chatId = await chatOfNote(db, note);
  return chatId ? (await listChat(db, chatId)).map((entry) => entry.content) : [];
};

describe("a note's chat", () => {
  it("is started once, when the first message is written", async () => {
    expect(await chatOfNote(db, noteId)).toBeNull();
    const chatId = await startChat(db, noteId);
    expect(await startChat(db, noteId)).toBe(chatId);
    expect(await chatOfNote(db, noteId)).toBe(chatId);
  });

  it("keeps messages in the order they were written, even within one millisecond", async () => {
    const chatId = await startChat(db, noteId);
    await addChatEntry(db, { chatId, noteId, role: "user", content: "What is a mutex?" }, 1000);
    await addChatEntry(db, { chatId, noteId, role: "assistant", content: "A lock.", model: "sonnet · Claude Code" }, 1000);
    await addChatEntry(db, { chatId, noteId, role: "user", content: "Thanks" }, 2000);

    const chat = await listChat(db, chatId);
    expect(chat.map((entry) => [entry.role, entry.content, entry.model])).toEqual([
      ["user", "What is a mutex?", null],
      ["assistant", "A lock.", "sonnet · Claude Code"],
      ["user", "Thanks", null],
    ]);
    expect(chat[0]).toMatchObject({ chatId, noteId, createdAt: 1000 });
  });

  it("keeps each note's chat apart until one is continued on another note", async () => {
    const other = await createNote(db, topicId, "Deadlocks");
    await say(noteId, "mine");
    await say(other.id, "theirs");
    expect(await contents(noteId)).toEqual(["mine"]);
    expect(await contents(other.id)).toEqual(["theirs"]);
  });

  it("can be cleared, and goes away with its note", async () => {
    await say(noteId, "hi");
    await leaveChat(db, noteId);
    expect(await chatOfNote(db, noteId)).toBeNull();
    expect(await db.select(`SELECT id FROM chats`)).toEqual([]);

    await say(noteId, "again");
    await deleteNote(db, noteId);
    expect(await db.select(`SELECT id FROM chat_messages`)).toEqual([]);
    expect(await db.select(`SELECT id FROM chats`)).toEqual([]);
  });

  it("keeps a web page shared with a message", async () => {
    const chatId = await startChat(db, noteId);
    const page = { url: "https://example.com/locks", title: "Locks", text: "Locks make threads wait.", selection: true };
    await addChatEntry(db, { chatId, noteId, role: "user", content: "Is this right?", page });
    await addChatEntry(db, { chatId, noteId, role: "assistant", content: "Mostly." });
    const [question, answer] = await listChat(db, chatId);
    expect(question.page).toEqual(page);
    expect(answer.page).toBeNull();
  });

  it("refuses a shared page that is not a web page, and cuts a very long one", async () => {
    const chatId = await startChat(db, noteId);
    const bad = { url: "javascript:alert(1)", title: "x", text: "x", selection: false };
    await expect(addChatEntry(db, { chatId, noteId, role: "user", content: "Q", page: bad })).rejects.toThrow();
    const long = { url: "https://a.com", title: "t".repeat(2000), text: "x".repeat(300_000), selection: false };
    await addChatEntry(db, { chatId, noteId, role: "user", content: "Q", page: long });
    const [entry] = await listChat(db, chatId);
    expect(entry.page?.text.length).toBe(200_000);
    expect(entry.page?.title.length).toBe(300);
  });

  it("refuses an unknown role or an empty message", async () => {
    const chatId = await startChat(db, noteId);
    await expect(addChatEntry(db, { chatId, noteId, role: "system" as "user", content: "x" })).rejects.toThrow();
    await expect(addChatEntry(db, { chatId, noteId, role: "user", content: "   " })).rejects.toThrow();
  });
});

describe("continuing a chat on another note", () => {
  it("lists earlier chats with their notes, newest first, leaving out empty ones", async () => {
    const other = await createTopic(db, "Networks");
    const tcp = await createNote(db, other.id, "TCP");
    await say(noteId, "What is a mutex?", 1000);
    await say(noteId, "And a semaphore?", 1500);
    await say(tcp.id, "Why three handshakes?", 2000);
    const empty = await createNote(db, topicId, "Empty");
    await startChat(db, empty.id);

    expect(await listChatsToContinue(db)).toEqual([
      {
        id: await chatOfNote(db, tcp.id),
        notes: [{ id: tcp.id, title: "TCP", topicName: "Networks" }],
        messageCount: 1,
        lastAt: 2000,
        firstQuestion: "Why three handshakes?",
      },
      {
        id: await chatOfNote(db, noteId),
        notes: [{ id: noteId, title: "Concurrency", topicName: "Operating systems" }],
        messageCount: 2,
        lastAt: 1500,
        firstQuestion: "What is a mutex?",
      },
    ]);
  });

  it("shares the chat: both notes see every message, whichever note it was written on", async () => {
    const deadlocks = await createNote(db, topicId, "Deadlocks");
    await say(noteId, "What is a mutex?");
    const chatId = (await chatOfNote(db, noteId))!;

    await continueChat(db, deadlocks.id, chatId);
    expect(await chatOfNote(db, deadlocks.id)).toBe(chatId);
    await say(deadlocks.id, "How do two mutexes deadlock?");

    expect(await contents(noteId)).toEqual(["What is a mutex?", "How do two mutexes deadlock?"]);
    expect(await contents(deadlocks.id)).toEqual(["What is a mutex?", "How do two mutexes deadlock?"]);
    expect((await otherNotesInChat(db, deadlocks.id)).map((note) => note.title)).toEqual(["Concurrency"]);
    expect((await otherNotesInChat(db, noteId)).map((note) => note.title)).toEqual(["Deadlocks"]);
    // one chat, listed once, under both notes
    const [listed] = await listChatsToContinue(db);
    expect(listed.notes.map((note) => note.title).sort()).toEqual(["Concurrency", "Deadlocks"]);
    expect(await listChatsToContinue(db)).toHaveLength(1);
  });

  it("will not replace a chat the note already has", async () => {
    const other = await createNote(db, topicId, "Deadlocks");
    await say(noteId, "mine");
    await say(other.id, "theirs");
    await expect(continueChat(db, other.id, (await chatOfNote(db, noteId))!)).rejects.toThrow();
    expect(await contents(other.id)).toEqual(["theirs"]);
    await expect(continueChat(db, other.id, "no-such-chat")).rejects.toThrow();
  });

  it("starting over on one note leaves the shared chat whole for the others", async () => {
    const deadlocks = await createNote(db, topicId, "Deadlocks");
    await say(noteId, "first");
    await continueChat(db, deadlocks.id, (await chatOfNote(db, noteId))!);
    await say(deadlocks.id, "second");

    await leaveChat(db, deadlocks.id);
    expect(await chatOfNote(db, deadlocks.id)).toBeNull();
    expect(await contents(noteId)).toEqual(["first", "second"]);
    // and the message written on the note that left stays even when that note is deleted
    await deleteNote(db, deadlocks.id);
    expect(await contents(noteId)).toEqual(["first", "second"]);
  });

  it("deleting a note keeps the shared chat whole; deleting the last note removes it", async () => {
    const deadlocks = await createNote(db, topicId, "Deadlocks");
    await say(noteId, "first");
    await continueChat(db, deadlocks.id, (await chatOfNote(db, noteId))!);
    await say(deadlocks.id, "second");

    await deleteNote(db, noteId);
    expect(await contents(deadlocks.id)).toEqual(["first", "second"]);
    expect(await otherNotesInChat(db, deadlocks.id)).toEqual([]);

    await deleteNote(db, deadlocks.id);
    expect(await db.select(`SELECT id FROM chat_messages`)).toEqual([]);
    expect(await db.select(`SELECT id FROM chats`)).toEqual([]);
  });

  it("deleting a topic keeps a chat shared with a note elsewhere", async () => {
    const parent = await createTopic(db, "Biology");
    const child = await createTopic(db, "Cells", parent.id);
    const cell = await createNote(db, child.id, "Mitochondria");
    await say(cell.id, "first");
    await continueChat(db, noteId, (await chatOfNote(db, cell.id))!);
    await say(noteId, "second");

    await deleteTopic(db, parent.id);
    expect(await contents(noteId)).toEqual(["first", "second"]);
    expect(await otherNotesInChat(db, noteId)).toEqual([]);
  });
});
