/**
 * Web addresses in Tutor's browser: what the address field leads to, and the
 * address in a chat message that Tutor should open and read.
 */

const SEARCH = "https://www.google.com/search?q=";

/** Endings that are file types far more often than places on the web ("node.js", "main.rs"). */
const FILE_ENDINGS = new Set([
  "c", "cpp", "cs", "css", "go", "h", "html", "java", "js", "json", "jsx", "kt", "md", "php", "py", "rb", "rs",
  "sh", "swift", "toml", "ts", "tsx", "txt", "yaml", "yml",
]);

const LOCAL_HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?([/?#].*)?$/i;
const DOMAIN = /^([a-z0-9-]+\.)+([a-z]{2,})(:\d+)?([/?#].*)?$/i;

export function isWebUrl(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function normalized(text: string): string | null {
  return isWebUrl(text) ? new URL(text).href : null;
}

/** A web address as typed (https:// added when it is left out), or a Google search for anything else. Null for nothing. */
export function addressToUrl(input: string): string | null {
  const text = input.trim();
  if (text === "") return null;
  const search = `${SEARCH}${encodeURIComponent(text)}`;
  if (/^https?:\/\//i.test(text)) return normalized(text) ?? search;
  if (/\s/.test(text)) return search;
  if (LOCAL_HOST.test(text)) return normalized(`http://${text}`) ?? search;
  const domain = DOMAIN.exec(text);
  // "node.js" alone is a search; "docs.rs/tokio", with a path, is a place
  const fileName = /^[^.:/?#]+\.[a-z]+$/i.test(text) && FILE_ENDINGS.has(domain?.[2].toLowerCase() ?? "");
  if (domain && !fileName) return normalized(`https://${text}`) ?? search;
  return search;
}

/** A Google search for the words, whatever they look like. */
export function searchUrl(words: string): string {
  return `${SEARCH}${encodeURIComponent(words.trim())}`;
}

/** The first web address in a message (http, https or www.), without the punctuation around it. */
export function firstUrl(text: string): string | null {
  const match = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/i.exec(text);
  if (!match) return null;
  let found = match[0];
  // trailing punctuation belongs to the sentence; a closing bracket only when it has no opening one
  for (;;) {
    const end = found.at(-1) ?? "";
    if (/[.,;:!?'"]/.test(end)) found = found.slice(0, -1);
    else if (end === ")" && count(found, "(") < count(found, ")")) found = found.slice(0, -1);
    else if (end === "]" && count(found, "[") < count(found, "]")) found = found.slice(0, -1);
    else break;
  }
  return normalized(/^www\./i.test(found) ? `https://${found}` : found);
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** "example.com/guide/locks" for https://www.example.com/guide/locks?x=1: for showing, not for opening. */
export function shortAddress(text: string): string {
  try {
    const url = new URL(text);
    const path = url.pathname === "/" ? "" : url.pathname.replace(/\/$/, "");
    return `${url.host.replace(/^www\./, "")}${path}`;
  } catch {
    return text;
  }
}

/**
 * An address on this computer or the local network (a router, a printer, a
 * program being written). Such pages are not opened and read just because
 * their address is in a message: what they show may be private.
 */
export function isLocalAddress(text: string): boolean {
  let host: string;
  try {
    host = new URL(text).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host.startsWith("[")) {
    const ip = host.slice(1, -1);
    return ip === "::1" || ip === "::" || /^f[cd][0-9a-f]{2}:/.test(ip) || /^fe[89ab][0-9a-f]:/.test(ip);
  }
  const parts = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!parts) return false;
  const [a, b] = [Number(parts[1]), Number(parts[2])];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
