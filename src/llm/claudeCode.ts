import { LlmError, type ChatMessage, type LlmProvider, type StreamOptions } from "./types";

/**
 * Claude through the Claude Code program on this computer. Claude Code is
 * signed in to the user's Claude account, so this uses their Claude plan
 * instead of a pay-per-use API key.
 *
 * Tutor runs `claude` once per request (see src-tauri/src/claude.rs): no
 * tools, none of the user's own Claude Code settings, nothing saved as a
 * Claude Code session. The conversation lives in Tutor; each request carries
 * it in full.
 */

export interface ClaudeCodeRequest {
  /** a Claude Code model name: an alias such as "sonnet", or a full model id */
  model: string;
  system: string;
  prompt: string;
}

export interface ClaudeCodeExit {
  /** the program's exit code; null when it was stopped */
  code: number | null;
  /** the end of what it wrote to stderr, to explain a failure */
  stderr: string;
  cancelled: boolean;
}

/** Starts `claude` and hands over each line it prints. Implemented by the desktop shell. */
export interface ClaudeCodeRunner {
  run(request: ClaudeCodeRequest, onLine: (line: string) => void, signal?: AbortSignal): Promise<ClaudeCodeExit>;
}

/** The models offered in Settings. Claude Code resolves each alias to the newest model of that kind. */
export const CLAUDE_CODE_MODELS = [
  { id: "sonnet", label: "Sonnet: fast and capable" },
  { id: "opus", label: "Opus: the most capable" },
  { id: "haiku", label: "Haiku: the fastest" },
] as const;

export const DEFAULT_CLAUDE_CODE_MODEL = "sonnet";

export type ClaudeLine = { kind: "text"; text: string } | { kind: "result"; ok: boolean; text: string } | { kind: "other" };

interface OutputLine {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: unknown;
  errors?: unknown;
  event?: { type?: string; delta?: { type?: string; text?: unknown } };
}

/** One line of `claude --output-format stream-json --include-partial-messages`. */
export function parseClaudeLine(line: string): ClaudeLine {
  let data: OutputLine;
  try {
    data = JSON.parse(line) as OutputLine;
  } catch {
    return { kind: "other" };
  }
  if (data.type === "stream_event") {
    const event = data.event;
    if (event?.type === "content_block_delta" && event.delta?.type === "text_delta" && typeof event.delta.text === "string") {
      return { kind: "text", text: event.delta.text };
    }
    return { kind: "other" };
  }
  if (data.type === "result") {
    const ok = data.is_error !== true && data.subtype === "success";
    return { kind: "result", ok, text: resultText(data) };
  }
  return { kind: "other" };
}

function resultText(data: OutputLine): string {
  if (typeof data.result === "string" && data.result.trim() !== "") return data.result;
  if (Array.isArray(data.errors)) return data.errors.filter((e) => typeof e === "string").join(" ");
  return "";
}

/**
 * Claude Code takes one prompt, not a list of messages, so earlier turns are
 * written out before the newest message. System messages become its system prompt.
 */
export function claudeCodePrompt(messages: ChatMessage[]): { system: string; prompt: string } {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");
  const turns = messages.filter((m) => m.role !== "system");
  const last = turns.at(-1);
  const earlier = turns.slice(0, -1);
  if (!last) return { system, prompt: "" };
  if (earlier.length === 0) return { system, prompt: last.content };

  const history = earlier.map((m) => `<${m.role}>\n${m.content}\n</${m.role}>`).join("\n\n");
  const prompt = [
    "The conversation so far, oldest first. Your earlier replies are marked assistant.",
    "",
    "<conversation>",
    history,
    "</conversation>",
    "",
    "Reply to the user's newest message:",
    "",
    last.content,
  ].join("\n");
  return { system, prompt };
}

const SIGN_IN = /log ?in|logged in|sign ?in|authenticat|api key|oauth|credential/i;

function failure(text: string): LlmError {
  if (SIGN_IN.test(text)) {
    return new LlmError(
      "Claude Code is not signed in to a Claude account. Open a terminal, run claude, sign in, then try again.",
    );
  }
  return new LlmError(text);
}

export function createClaudeCodeProvider(config: { model: string; runner: ClaudeCodeRunner }): LlmProvider {
  async function run(messages: ChatMessage[], options: Partial<StreamOptions>): Promise<string> {
    if (options.signal?.aborted) throw new LlmError("Stopped.");
    const { system, prompt } = claudeCodePrompt(messages);
    let text = "";
    let outcome: { ok: boolean; text: string } | null = null;

    const exit = await config.runner.run(
      { model: config.model, system, prompt },
      (line) => {
        const parsed = parseClaudeLine(line);
        if (parsed.kind === "text") {
          text += parsed.text;
          options.onUpdate?.(text);
        } else if (parsed.kind === "result") {
          outcome = parsed;
        }
      },
      options.signal,
    );

    if (exit.cancelled || options.signal?.aborted) throw new LlmError("Stopped.");
    const final = outcome as { ok: boolean; text: string } | null;
    if (final && !final.ok) throw failure(final.text || "Claude Code could not answer.");
    if (!final) {
      const detail = exit.stderr.trim().slice(0, 400);
      throw failure(`Claude Code stopped without answering${exit.code !== null ? ` (exit code ${exit.code})` : ""}${detail ? `: ${detail}` : "."}`);
    }
    if (text === "" && final.text) {
      text = final.text;
      options.onUpdate?.(text);
    }
    if (text.trim() === "") throw new LlmError("The model returned no text.");
    return text;
  }

  return {
    id: "claude-code",
    label: "Claude Code",
    kind: "cloud",
    model: config.model,
    complete: (messages, options = {}) => run(messages, options),
    stream: (messages, options) => run(messages, options),
  };
}
