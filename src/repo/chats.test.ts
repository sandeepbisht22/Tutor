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
  it("offers only chats from the same sub-topic, newest first, leaving out empty ones", async () => {
    // kubernetes › Source, kubernetes › Notes, Docker › Notes
    const kubernetes = await createTopic(db, "kubernetes");
    const k8sSource = await createTopic(db, "Source", kubernetes.id);
    const k8sNotes = await createTopic(db, "Notes", kubernetes.id);
    const docker = await createTopic(db, "Docker");
    const dockerNotes = await createTopic(db, "Notes", docker.id);

    const pods = await createNote(db, k8sNotes.id, "Pods");
    await say(pods.id, "What is a pod?", 1000);
    await say(pods.id, "And a ReplicaSet?", 1500);
    const services = await createNote(db, k8sNotes.id, "Services");
    await say(services.id, "What is a ClusterIP?", 2000);
    // chats elsewhere, newer, are not offered: another topic's Notes, a sibling sub-topic, the parent topic
    await say((await createNote(db, dockerNotes.id, "Start")).id, "Role: my Docker mentor", 3000);
    await say((await createNote(db, k8sSource.id, "Readme")).id, "Summarise this", 4000);
    await say((await createNote(db, kubernetes.id, "Overview")).id, "What is Kubernetes?", 5000);
    await startChat(db, (await createNote(db, k8sNotes.id, "Empty")).id);

    const deployments = await createNote(db, k8sNotes.id, "Deployments");
    expect(await listChatsToContinue(db, deployments.id)).toEqual([
      {
        id: await chatOfNote(db, services.id),
        notes: [{ id: services.id, title: "Services" }],
        messageCount: 1,
        lastAt: 2000,
        firstQuestion: "What is a ClusterIP?",
      },
      {
        id: await chatOfNote(db, pods.id),
        notes: [{ id: pods.id, title: "Pods" }],
        messageCount: 2,
        lastAt: 1500,
        firstQuestion: "What is a pod?",
      },
    ]);
    // and a note in Docker › Notes is offered only the Docker chat
    const dockerNote = await createNote(db, dockerNotes.id, "Images");
    expect((await listChatsToContinue(db, dockerNote.id)).map((chat) => chat.firstQuestion)).toEqual(["Role: my Docker mentor"]);
  });

  it("will not carry a chat on in another topic", async () => {
    const docker = await createTopic(db, "Docker");
    const start = await createNote(db, docker.id, "Start");
    await say(start.id, "Role: my Docker mentor");
    await expect(continueChat(db, noteId, (await chatOfNote(db, start.id))!)).rejects.toThrow("topic");
    expect(await chatOfNote(db, noteId)).toBeNull();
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
    const third = await createNote(db, topicId, "Semaphores");
    const listed = await listChatsToContinue(db, third.id);
    expect(listed).toHaveLength(1);
    expect(listed[0].notes.map((note) => note.title).sort()).toEqual(["Concurrency", "Deadlocks"]);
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

  it("deleting a topic keeps a chat shared with a note elsewhere (shared before chats kept to one topic)", async () => {
    const parent = await createTopic(db, "Biology");
    const child = await createTopic(db, "Cells", parent.id);
    const cell = await createNote(db, child.id, "Mitochondria");
    await say(cell.id, "first");
    // the first release of shared chats let a chat cross topics
    await db.execute(`UPDATE notes SET chat_id = $1 WHERE id = $2`, [await chatOfNote(db, cell.id), noteId]);
    await say(noteId, "second");

    await deleteTopic(db, parent.id);
    expect(await contents(noteId)).toEqual(["first", "second"]);
    expect(await otherNotesInChat(db, noteId)).toEqual([]);
  });
});
