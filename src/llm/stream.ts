import { stripThinking } from "./json";
import type { ChatMessage, LlmProvider, StreamOptions } from "./types";

/** Replies that arrive piece by piece: reading the stream, and what of it to show. */

export interface SseEvent {
  /** the `event:` name, empty when the server sent none */
  event: string;
  data: string;
}

/**
 * Read a server-sent-events body and hand over each complete event. Pieces of
 * the body can end anywhere, even inside a line or a character.
 */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (event: SseEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let event = "";
  let data: string[] = [];

  const dispatch = () => {
    if (data.length > 0) onEvent({ event, data: data.join("\n") });
    event = "";
    data = [];
  };
  const takeLine = (line: string) => {
    if (line === "") return dispatch();
    if (line.startsWith(":")) return; // a comment, sent to keep the connection open
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) takeLine(line);
      if (done) break;
    }
    dispatch(); // a last event the server did not end with a blank line
  } catch (error) {
    // stop the download too, not only the reading
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const OPEN = "<think>";

/**
 * The part of a reply to show while it is still arriving: the model's own
 * "thinking out loud" is hidden, including a block that is not finished yet,
 * and a trailing "<thi" waits until it is clear whether it starts one.
 */
export function visibleReply(raw: string, done: boolean): string {
  let text = stripThinking(raw);
  const open = text.toLowerCase().indexOf(OPEN);
  if (open !== -1) text = text.slice(0, open);
  else if (!done) text = text.slice(0, text.length - partialTagLength(text));
  return text.trim();
}

/** How many characters at the end of `text` could be the start of "<think>". */
function partialTagLength(text: string): number {
  const lower = text.toLowerCase();
  for (let length = Math.min(OPEN.length - 1, lower.length); length > 0; length--) {
    if (OPEN.startsWith(lower.slice(-length))) return length;
  }
  return 0;
}

/** Ask for a reply piece by piece when the provider can, otherwise in one piece. */
export async function streamReply(provider: LlmProvider, messages: ChatMessage[], options: StreamOptions): Promise<string> {
  if (provider.stream) return provider.stream(messages, options);
  const reply = visibleReply(await provider.complete(messages, options), true);
  options.onUpdate(reply);
  return reply;
}
