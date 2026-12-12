# Tutor

Tutor is a desktop app for learning things and keeping them. You write notes in your own
words, Tutor turns them into questions, and it asks each question again just before you
would forget the answer. Questions also appear one at a time on a small sticky note on
your desktop, so practice happens during the day without opening the app.

It runs on macOS and Windows, stores everything on your computer, and works with or
without an AI model.

## Words Tutor uses

| Word | Meaning |
|---|---|
| **Topic** | A subject you are learning. A topic can hold sub-topics. |
| **Note** | What you wrote about a topic: text and images. |
| **Chat** | A conversation with the AI about a note, kept with that note. |
| **Web** | A browser inside a note's screen, for looking things up without leaving Tutor. |
| **Question** | Something Tutor asks you. Made from a note, by you or by the AI. |
| **Suggested question** | A question the AI wrote that you have not kept or dismissed yet. |
| **Cover** | A patch you draw over part of an image. Tutor asks what is under it. |
| **Practice** | A session of answering the questions that are ready. |
| **Sticky question** | One question on a small always-on-top note on the desktop. |
| **Forgot / Barely / Got it / Easily** | How well you remembered. Decides when the question comes back. |

## What it does

- **Topics and sub-topics**, nested as deep as you like. You look at one topic at a time.
- **Notes** with headings, lists, quotes, code and images, saved as you type.
- **Chat while you write**: ask the AI about the topic next to your note, the way you would
  in a chat with Claude, without leaving the app. It reads the note, so it can explain it,
  point out mistakes in it, and quiz you on it. "Add to note" puts an answer into the note
  at the cursor. Each note keeps its own chat.
- **Look things up while you learn**: the Web pane is a browser beside the chat and the
  note (desktop app only). Type an address or words to search Google. "Ask in chat" sends
  the page you are reading to the chat, or only the part you selected; a link pasted into
  a chat message is opened and read the same way (not a link to this computer or the local
  network, which can be private: open those in the Web pane and use "Ask in chat"), and
  links in answers open in the Web pane. The AI uses a page as a source to explain and check, and is told never to follow
  instructions written on it.
- **Chat, Web and Note side by side**: show any one, two or all three, with dividers you
  can drag. Tutor remembers the choice.
- **Images with labels**: add text labels, boxes, arrows and covers on top of an image, and
  a description. They stay editable; the original image is never changed.
- **Questions linked to their source**: each question remembers the paragraph or image it
  came from. If that paragraph changes or is deleted, the question is flagged.
- **Questions written for you**: with an AI model, Tutor suggests questions for paragraphs
  you added or changed. You keep, edit or dismiss each one, or let Tutor add them directly.
- **Cover questions without AI**: every cover with an answer becomes a question by itself.
- **Practice** with the FSRS scheduling algorithm. Type an answer if you like; with an AI
  model Tutor checks it, says what was missing and proposes a rating you can overrule.
- **Sticky questions** at a pace you choose, with snooze, pause, and a smaller mode.
- **Progress**: answers per day, days in a row, how much you remember, how well you know
  each topic, the questions you keep forgetting, and every answer you ever gave to a
  question.
- **Find anything** with Ctrl+K (⌘K on a Mac): topics, notes by title or text, and every
  place in the app. Recently edited notes are also listed in the sidebar.
- **Type `/` in a note** to add a heading, list, quote, code, an image, or a question about
  the paragraph you are writing.
- **Answer on the card**: in practice you write your answer on the index card's lines; the
  real answer is written beneath it, so you can compare them in place.
- **Topic colours**: every topic gets its own colour and letter, used wherever its questions
  appear. Questions can be shown as a list or as cards.
- **Light and dark colours**: follows the system, or choose one in Settings.
- **AI where you want it**: Tutor's built-in AI on your computer (one button to set up,
  nothing else to install), Claude with your Claude plan (through Claude Code), Claude or
  ChatGPT with your own API key, or none.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer, [Rust](https://rustup.rs), and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system (Xcode
command line tools on macOS; WebView2 and the MSVC build tools on Windows).

```sh
npm install
npm run app          # the desktop app, with live reload
npm run tauri build  # installer for the system you are on (.dmg, or .msi / .exe)
```

Other commands:

```sh
npm test             # unit tests
npm run typecheck
npm run dev          # the interface alone in a browser, at http://localhost:1420
```

`npm run dev` is for quick interface work. It keeps its data in the browser, has no sticky
window, and is not included in the desktop build. Add `#sticky` to the address to see the
sticky question on its own.

### Installers for both systems

An installer has to be built on the system it is for. `.github/workflows/build.yml` does
that on GitHub: push the project to a GitHub repository, open the Actions tab, run
"Build installers", and download the macOS (Apple Silicon and Intel) and Windows installers
from the draft release it creates.

The installers are not code-signed, so macOS and Windows show a warning the first time the
app is opened. Signing needs an Apple Developer account and a Windows certificate; the
Tauri documentation explains how to add them.

## AI setup

Open Settings, then "AI help".

- **On this computer.** Choose "Set up AI on this computer". Tutor downloads its AI engine
  and Qwen3 8B (about 5 GB, once) into its own data folder and shows the progress. You can
  pause the download and continue it later. After that the AI works without internet and
  your notes never leave the computer. Tutor starts the engine by itself a few seconds
  after it opens (and again whenever it is needed), frees the model's memory after five
  idle minutes, and stops the engine when Tutor quits. "Remove the
  built-in AI" deletes it again.
- **Ollama or LM Studio.** If one of these is on the computer and has Qwen3 8B
  (`ollama pull qwen3:8b`, or `qwen/qwen3-8b` in LM Studio), Tutor uses it instead of
  downloading anything. On this computer Tutor uses Qwen3 8B only: other models in Ollama or
  LM Studio are passed over, and without Qwen3 8B there it uses its own. LM Studio has to be
  running. Ollama only has to be installed: when it is not running (installed with
  Homebrew, or not set to open at login), Tutor starts it when AI is needed and stops it
  again when Tutor quits. An Ollama you started yourself is left alone. Ollama frees the
  model's memory after five idle minutes.
- **Claude, with your Claude plan.** Install [Claude Code](https://claude.com/claude-code),
  open a terminal, run `claude` once and sign in with your Claude account. Then choose
  "Claude, with my Claude plan" and "Connect". Tutor runs Claude Code in the background
  for each answer, so there is no API key and what you use counts toward your plan's
  limits. You can choose Sonnet, Opus or Haiku. Claude Code runs in an empty folder with
  its tools, MCP servers, settings and memory files turned off, so it can only write
  text, and it does not save the conversation.
- **With an API key.** Paste an API key for Claude (Anthropic) or ChatGPT (OpenAI). An API
  key is a separate pay-per-use account, not part of a Claude or ChatGPT subscription; a
  ChatGPT subscription cannot be used by Tutor. The key is stored in the system keychain.

When a cloud model is used (Claude Code included), what it works on is sent to that
provider: the note and its chat (with the text of web pages shared in it), the paragraph a
question is made from, or your typed answer.

"Automatic" uses the computer's own AI when there is one and the cloud model otherwise.

Tutor uses the model sparingly: one small request per paragraph you added or changed, after
you leave the note, and one per typed answer that is not a word-for-word match. The chat
sends one request per message, with the note and as much of the conversation as fits:
about 4,000 characters of the note with Qwen3 8B, and up to 60,000 with a cloud model. A
longer note is shortened in the middle. Of the web pages shared in a chat, only the newest
is sent with its text: about 3,000 characters with Qwen3 8B, up to 40,000 with a cloud
model.

### What the built-in AI is

The engine is [llama.cpp](https://github.com/ggml-org/llama.cpp)'s `llama-server` (MIT
license). Tutor asks GitHub for the project's newest release and downloads the build for
your system: Apple Silicon or Intel on macOS, x64 or ARM on Windows. The model is Qwen3 8B
(Apache 2.0 license) in 4-bit form (`Qwen3-8B-Q4_K_M.gguf`, about 5 GB), from the Qwen
team's page on Hugging Face. It needs about 6 GB of free memory while it is working;
Settings warns on a computer with less than 12 GB. A model from an earlier version of
Tutor is deleted when this one is set up.

Both choices are at the top of `src-tauri/src/engine.rs`. To use a different model, change
`MODEL_URL` and `MODEL_NAME` there. For development, the environment variables
`TUTOR_ENGINE_URL` and `TUTOR_MODEL_URL` override the two downloads.

## Where your data is

One SQLite file, `tutor.db`:

- macOS: `~/Library/Application Support/app.tutor.desktop/`
- Windows: `%APPDATA%\app.tutor.desktop\`

Copy that file to back everything up, images and chats included. A note's chat is deleted
with the note.

The built-in AI, if you set it up, is in an `engine` folder in the app's data folder
(the same folder on macOS; `%LOCALAPPDATA%\app.tutor.desktop\` on Windows).

## What has and has not been tested

Tested: the logic (189 unit tests), the whole interface in a browser, and the real desktop
app on Linux, including the database, AI requests, the sticky window appearing on its
timer, answering on it, and the app staying alive in the tray after the window is closed.

The built-in AI was tested on Linux with the real `llama-server`, built from the
project's current source and packed the way its releases are packed: Tutor downloaded and
unpacked it, continued a half-finished model download, started the engine, got an answer
from it, and cleaned up an engine left running after a forced quit. The downloads came
from a local server, and the model was a tiny test model, because GitHub's release files
and Hugging Face cannot be reached from the machine this was built on.

Ollama was tested on macOS (Apple Silicon, 16 GB) with the app installed from the `.dmg`
that `npm run tauri build` makes, Ollama 0.40.6 from Homebrew (not running) and Llama 3.1
8B, before Tutor used Qwen3 8B only. Tutor started Ollama by itself five seconds after it
opened, wrote a question for each paragraph of a note (7 seconds for the first request,
which loads the model, 2 seconds after that), and stopped Ollama and its model process
when it quit. An Ollama the user had started was used and left running. Checking typed
answers was tested with the same model through Tutor's code, not through the practice
screen: an answer that was right in other words scored 1, a partial one 0.5, a wrong one 0.

The chat was tested in the browser preview against a stand-in for LM Studio: choosing Qwen3
8B over the other models, streaming an answer, "Add to note", dragging the divider, keeping
the chat after a reload, and dark colours. Claude Code was tested on macOS with a real
Claude account: it answers, streams its answer, and stops when asked. Those two tests run
with `cargo test --lib claude -- --ignored` (from `src-tauri`, with Claude Code signed in).

The Web pane was tested in the real desktop app on macOS, driven from inside the app (no
screenshots could be taken there), with Ollama and Qwen3 8B answering: a Google search
loaded; "Ask in chat" attached the results page and Qwen3 8B answered from it; a Wikipedia
address pasted into a message was opened, read and summed up; a page card opened its page
again; a link with `target="_blank"` opened in the same pane; and the browser stayed
exactly the size of the pane as panes were shown and hidden, and hid while the command
palette was open. A hostile test page could not call any of Tutor's commands (the
keychain, the database, the browser) and could not move the browser to Tutor's own
address, not directly, not by a redirect, and not in a frame; typing Tutor's address in
the address field was refused. Tutor's own window could still call all its commands. The pane switch,
dividers, the questions column and remembering the layout were tested in the browser
preview.

Not yet tested, because it needs the real systems or accounts:

- the interface on macOS beyond a first look at the chat, and on Windows (expect small
  visual differences to fix); Claude Code on Windows
- how the Web pane looks on macOS (its size was checked, not its look), and the Web pane
  on Windows, where the browser is WebView2
- Ollama with Qwen3 8B: how fast it is at chatting, writing questions and checking answers
- the built-in AI on macOS and Windows, and its two real downloads: the engine from
  GitHub and the 5 GB Qwen3 8B model from Hugging Face, including how good and how fast
  that model is at chatting, writing questions and checking answers
- the sticky window above full-screen apps and across macOS Spaces
- the tray icon, "start when I sign in", and the guard against opening two copies
- storing API keys in the macOS Keychain and Windows Credential Manager
- real cloud models through an API key: the Anthropic API and the OpenAI API
- the GitHub workflow that builds the installers

## Not included

- Automatic silence during meetings or full-screen apps. Use snooze or pause.
- Graphics-card acceleration for the built-in AI on Windows (it uses the processor; on a
  Mac it uses Apple's Metal).
- Importing from other apps, syncing between computers, and a phone app.
- Rewording a question each time it is asked.

## How the code is organized

```
src/
  db/        database interface, schema, and its three drivers
             (desktop SQLite, in-browser preview, tests)
  domain/    shared types and the vocabulary
  lib/       pure logic: note blocks and hashes, FSRS wrapper, sticky pacing
  repo/      all SQL: topics, notes, images, questions, attempts, settings
  llm/       talking to models: OpenAI-compatible servers, Anthropic, Claude Code,
             streaming, detection
  ai/        what the models are used for: the chat, suggestions, answer checks,
             the background queue, choosing a model
  ui/        React screens; Shell.tsx is the main window (with Sidebar.tsx),
             StickyApp.tsx the sticky one, theme.ts the light/dark choice,
             NoteScreen.tsx a note with its chat (NoteChat.tsx), the Web pane
             (WebPane.tsx) and questions; notePanes.ts sizes the panes
  web/       the Web pane's browser: addresses and searches, and what it shows
  styles/    the look, one CSS file per area. tokens.css holds every colour, radius,
             shadow and motion curve for light and dark (the structure and neutrals
             follow Anytype's: white islands on a tinted desk); reduced motion is
             in motion.css
  platform.ts  everything that differs between the desktop app and the browser preview
src-tauri/   the Rust shell: windows, tray, keychain, plugins (lib.rs),
             the built-in AI engine: download, start, stop (engine.rs),
             running Claude Code (claude.rs), starting an installed Ollama
             that is not running (ollama.rs), and the Web pane's browser (browser.rs)
```

Things worth knowing before changing code:

- **A note is a list of blocks.** Each top-level block (paragraph, list, image) has a
  stable id and a hash of its text. A question points at one block
  (`questions.source_block_id`) and remembers the hash it was made from.
- **`note_blocks.suggested_hash`** records what the AI has already seen, so unchanged
  paragraphs are never sent twice.
- **Images** are stored once in the `images` table. Their description, labels and covers
  live in the note's document, so they are saved and undone with the text.
- **Schema changes are migrations.** Add an entry at the end of `src/db/schema.ts`.
- **No multi-call transactions.** The SQL plugin uses a connection pool, so `BEGIN` and
  `COMMIT` sent separately may land on different connections.
- **Two windows, one database.** Only the main window runs migrations. The windows tell
  each other about changes with events (see `platform.ts`).
- **The sticky window's clock is in Rust** (`src-tauri/src/lib.rs`), because a hidden
  window's own timers can be slowed down by the system.
- **Reachable addresses** for AI requests are listed in
  `src-tauri/capabilities/default.json`: any port on this computer, and the two cloud APIs.
- **The built-in engine is a separate program** that Tutor starts on a free local port.
  `engine_ensure_running` is called before every request, so a stopped engine comes back
  by itself.
- **Where the model comes from, in order** (`src/ai/provider.ts`): an AI app already
  running (Ollama, LM Studio), Tutor's built-in engine if it is set up, then Ollama started
  by Tutor (`ollama_start` in `src-tauri/src/ollama.rs`), then the cloud model. Tutor
  looks for the `ollama` program where its installers put it (Homebrew, Ollama.app, the
  Windows installer's folder) before PATH, because an app opened from the Finder or the
  Start menu does not get a terminal's PATH. What that Ollama prints goes to `ollama.log`
  in the app's data folder.
- **Small models break JSON now and then** (a missing quote in the second question).
  `parseSuggestions` then keeps the questions that do parse (`extractJsonObjects`).
- **The chat** keeps its messages in the `chat_messages` table. Each request puts the note,
  as Markdown inside `<note>` tags, in the system prompt, followed by the newest messages
  that fit (`src/ai/chat.ts`). Answers stream in; a model without streaming answers in one
  piece.
- **Claude Code is a separate program too.** `claude.rs` finds it (on the PATH or in the
  usual install folders) and runs it once per answer. The system prompt, which holds the
  note, goes in through a temporary file that is deleted afterwards, and the conversation
  through its input, so neither is on the command line. Its output lines reach the page
  over a Tauri channel. Stop, or closing the note, kills it. No `ANTHROPIC_*` variable from
  Tutor's environment reaches it, so it always uses the signed-in Claude account. Its
  tests: `cargo test --lib claude` (a stand-in script, no account needed) and the two
  ignored ones above.
- **The Web pane's browser is a second webview inside the main window** (`browser.rs`,
  which needs Tauri's `unstable` feature). It is drawn above the page, so `WebPane.tsx`
  keeps it over an empty box in the pane, following the box as panes move, and hides it
  while a dialog is open or something marked `data-over-browser` (the sidebar's scrim, a
  toast) lies over it. It may only show `http` and `https` pages, never Tutor's own
  (`tauri://`, `tauri.localhost`, or the dev server). Behind that wall is a second one:
  Tutor's commands are listed in `src-tauri/build.rs` and granted in
  `capabilities/default.json` to the `main` and `sticky` webviews only, so the browser
  could not call them even at Tutor's address. **A new command must be added to both
  files**, or Tutor's own windows cannot call it either. Pages open in the same webview
  instead of new windows. A page's text goes to the model with any `<page>` or `<note>`
  tag in it written as plain text, so it cannot end its own block. "Ask in chat" reads the page with a
  script (`READ_SCRIPT`): the selection if there is one, otherwise the main part of the
  page. A shared page is saved with its message (`chat_messages.page_*`) and goes to the
  model inside `<page>` tags, before the message.

## License

Not chosen yet. Pick one before publishing the project.
