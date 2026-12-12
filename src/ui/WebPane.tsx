import { ArrowLeft, ArrowRight, Globe, LoaderCircle, MessageSquareText, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { SharedPage } from "../domain/types";
import { browserAvailable, browserGo, browserHide, browserPlace } from "../platform";
import { addressToUrl, searchUrl } from "../web/address";
import { dismissProblem, onPageOpened, openPage, readPage, useBrowserView } from "../web/browser";
import { hasArea, overlaps, roundBox, sameBox, type Box } from "../web/browserView";
import { errorText } from "./app";

interface Props {
  /** for the searches offered before any page is open */
  subject: string;
  /** controls at the start of the bar (the pane switch) */
  leading?: ReactNode;
  /** controls at the end of the bar */
  trailing?: ReactNode;
  /** "Ask in chat": the page (or the part selected) goes to the chat */
  onAsk(page: SharedPage): void;
}

/** after something moves, the browser follows the pane for this many quiet frames (a sliding sidebar, say) */
const FOLLOW_FRAMES = 20;
/** a slow check for moves nothing reports */
const CHECK_EVERY = 500;

/**
 * Looking things up without leaving Tutor. The page itself is shown by the
 * desktop shell's browser, laid exactly over this pane's empty box; the bar
 * above it is part of Tutor.
 */
export function WebPane({ subject, leading, trailing, onAsk }: Props) {
  const view = useBrowserView();
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const hasPage = view.url !== "";
  const shownProblem = problem ?? (view.problem || null);

  useBrowserPlacement(box);

  // a new page replaces what the field showed, unless the student is typing in it
  useEffect(() => {
    if (document.activeElement !== field.current) setDraft(null);
    setProblem(null);
  }, [view.url]);

  const go = async (url: string) => {
    setProblem(null);
    if (!browserAvailable) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    // when it cannot be opened the reason shows below the bar (view.problem)
    await openPage(url).catch(() => undefined);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const url = addressToUrl(draft ?? view.url);
    if (!url) return;
    setDraft(null);
    field.current?.blur();
    void go(url);
  };

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;
    setDraft(null);
    event.currentTarget.blur();
  };

  const navigate = (to: "back" | "forward" | "reload") => {
    setProblem(null);
    browserGo(to).catch((error: unknown) => setProblem(errorText(error)));
  };

  const ask = async () => {
    setAsking(true);
    setProblem(null);
    try {
      onAsk(await readPage());
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setAsking(false);
    }
  };

  return (
    <section className="web" aria-label="Web">
      <div className="web-bar">
        {leading}
        <div className="web-nav">
          <button type="button" className="icon-btn" aria-label="Back" title="Back" disabled={!hasPage} onClick={() => navigate("back")}>
            <ArrowLeft size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Forward" title="Forward" disabled={!hasPage} onClick={() => navigate("forward")}>
            <ArrowRight size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Reload" title="Reload" disabled={!hasPage} onClick={() => navigate("reload")}>
            <RotateCw size={15} />
          </button>
        </div>
        <form className="web-address" onSubmit={onSubmit} role="search">
          {view.loading ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Globe size={14} aria-hidden="true" />}
          <input
            ref={field}
            value={draft ?? view.url}
            placeholder="Search Google or type an address"
            aria-label="Address"
            title={view.title || undefined}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            onChange={(event) => setDraft(event.target.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={onFieldKey}
          />
        </form>
        <button
          type="button"
          className="btn web-ask"
          disabled={!hasPage || asking || !browserAvailable}
          title="Share this page with the chat. Select text first to share only that part."
          onClick={() => void ask()}
        >
          {asking ? <LoaderCircle size={15} className="spin" /> : <MessageSquareText size={15} />}
          Ask in chat
        </button>
        {trailing}
        {view.loading && <span className="web-progress" aria-hidden="true" />}
      </div>

      {shownProblem && (
        <div className="web-problem" role="alert">
          <span>{shownProblem}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss"
            title="Dismiss"
            onClick={() => {
              setProblem(null);
              dismissProblem();
            }}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* the browser is laid over this box; before the first page it shows a way to start */}
      <div className="web-view" ref={box}>
        {!hasPage && <Start subject={subject} onGo={(url) => void go(url)} />}
      </div>
    </section>
  );
}

function Start({ subject, onGo }: { subject: string; onGo(url: string): void }) {
  const words = subject.trim();
  const searches = words
    ? [
        { label: `Search Google for “${words}”`, url: searchUrl(words) },
        { label: `Look up “${words}” on Wikipedia`, url: `https://en.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(words)}` },
      ]
    : [];
  return (
    <div className="chat-welcome web-start">
      <span className="chat-welcome-icon" aria-hidden="true">
        <Globe size={20} />
      </span>
      <h2>Look it up without leaving Tutor</h2>
      <p className="muted">
        {browserAvailable
          ? "Search Google or type an address above. Reading something worth asking about? Press Ask in chat and the chat reads it with you."
          : "Pages show here in the desktop app. In this browser preview they open in a new tab."}
      </p>
      {searches.length > 0 && (
        <div className="chat-starters">
          {searches.map((search) => (
            <button key={search.url} type="button" className="chat-starter" onClick={() => onGo(search.url)}>
              {search.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Tutor's own things that can lie over the Web pane: the browser is drawn above
 * everything of Tutor's, so it steps aside for them. Dialogs (aria-modal) hide
 * it wherever they are; anything marked `data-over-browser` (the sidebar's
 * scrim, a toast) only when it overlaps the pane.
 */
function covered(pane: Box): boolean {
  if (document.querySelector('[aria-modal="true"]')) return true;
  return [...document.querySelectorAll<HTMLElement>("[data-over-browser]")].some((element) =>
    overlaps(roundBox(element.getBoundingClientRect()), pane),
  );
}

/**
 * Keeps the desktop shell's browser exactly over `target`: placed when the
 * pane appears or moves, hidden while something of Tutor's lies over it, and
 * when the pane goes away.
 */
function useBrowserPlacement(target: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = target.current;
    if (!browserAvailable || !element) return;
    /** where the browser was put (null: hidden); undefined when that is not known */
    let placed: Box | null | undefined = undefined;
    let frame = 0;
    let quiet = 0;

    const place = (force = false): boolean => {
      const rect = roundBox(element.getBoundingClientRect());
      const next = !hasArea(rect) || covered(rect) ? null : rect;
      if (!force && placed !== undefined && sameBox(next, placed)) return false;
      placed = next;
      // until a browser has really been put there (there is none before the first page), the next check tries again
      const forget = () => {
        if (placed === next) placed = undefined;
      };
      if (next) void browserPlace(next).then((shown) => shown || forget(), forget);
      else void browserHide().catch(forget);
      return true;
    };
    const follow = () => {
      quiet = 0;
      if (frame !== 0) return;
      const step = () => {
        quiet = place() ? 0 : quiet + 1;
        frame = quiet < FOLLOW_FRAMES ? requestAnimationFrame(step) : 0;
      };
      frame = requestAnimationFrame(step);
    };

    place(true);
    const stopOpened = onPageOpened(() => place(true));
    const resize = new ResizeObserver(follow);
    resize.observe(element);
    resize.observe(document.documentElement);
    // dialogs opening and closing, panes shown, hidden or dragged
    const changes = new MutationObserver(follow);
    changes.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-modal"] });
    window.addEventListener("resize", follow);
    const timer = setInterval(() => place(), CHECK_EVERY);

    return () => {
      cancelAnimationFrame(frame);
      stopOpened();
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", follow);
      clearInterval(timer);
      void browserHide().catch(() => undefined);
    };
  }, [target]);
}
