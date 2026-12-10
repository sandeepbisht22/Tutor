import { marked, type Tokens } from "marked";

/**
 * Fitting a model's Markdown into a note. A note cannot hold tables (the
 * editor would run every cell into one line), so each row becomes a list item
 * labelled by its first cell: "**Owner**: Mutex: the thread · Semaphore: none".
 */

const SEPARATOR = " · ";

function bold(text: string): string {
  return text.includes("**") ? text : `**${text}**`;
}

function rowAsItem(header: Tokens.TableCell[], row: Tokens.TableCell[]): string | null {
  const cells = row.map((cell) => cell.text.trim());
  if (header.length < 2) return cells[0] ? `- ${cells[0]}` : null;

  const [label, ...rest] = cells;
  const values = rest.flatMap((value, index) => {
    if (!value) return [];
    const name = header[index + 1]?.text.trim();
    return [name ? `${name}: ${value}` : value];
  });
  const parts = [label ? bold(label) : "", values.join(SEPARATOR)].filter(Boolean);
  return parts.length > 0 ? `- ${parts.join(": ")}` : null;
}

function tableAsList(table: Tokens.Table): string {
  const items = table.rows.flatMap((row) => rowAsItem(table.header, row) ?? []);
  return items.length > 0 ? `${items.join("\n")}\n\n` : "";
}

export function tablesAsLists(markdown: string): string {
  const tokens = marked.lexer(markdown, { gfm: true });
  if (!tokens.some((token) => token.type === "table")) return markdown;
  return tokens.map((token) => (token.type === "table" ? tableAsList(token as Tokens.Table) : token.raw)).join("");
}

/** Marked ends a code block with a line break, which the editor would keep as an empty last line. */
export function trimCodeBlockEnds(html: string): string {
  return html.replace(/\n+<\/code><\/pre>/g, "</code></pre>");
}
