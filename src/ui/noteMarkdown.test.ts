import { describe, expect, it } from "vitest";
import { tablesAsLists, trimCodeBlockEnds } from "./noteMarkdown";

describe("tablesAsLists", () => {
  it("turns each row of a table into a list item labelled by its first cell", () => {
    const markdown = [
      "Compare them:",
      "",
      "| | Mutex | Semaphore |",
      "|---|---|---|",
      "| Holders at once | 1 | up to N |",
      "| Owner | the thread that locked it | none |",
      "",
      "That is all.",
    ].join("\n");

    const result = tablesAsLists(markdown);

    expect(result).toContain("Compare them:");
    expect(result).toContain("- **Holders at once**: Mutex: 1 · Semaphore: up to N");
    expect(result).toContain("- **Owner**: Mutex: the thread that locked it · Semaphore: none");
    expect(result).toContain("That is all.");
    expect(result).not.toContain("|");
  });

  it("keeps a one-column table as a plain list", () => {
    const markdown = "| Step |\n|---|\n| Lock |\n| Unlock |\n";
    expect(tablesAsLists(markdown).trim()).toBe("- Lock\n- Unlock");
  });

  it("leaves out empty cells and does not bold a label twice", () => {
    const markdown = "| Name | Size |\n|---|---|\n| **Big** | |\n| Small | 1 |\n";
    const result = tablesAsLists(markdown);
    expect(result).toContain("- **Big**\n");
    expect(result).not.toContain("****");
    expect(result).toContain("- **Small**: Size: 1");
  });

  it("leaves Markdown without tables as it was", () => {
    const markdown = "# Title\n\nSome *text* with `a | pipe`.\n\n- one\n- two\n";
    expect(tablesAsLists(markdown)).toBe(markdown);
  });

  it("keeps the text around a table apart from the list", () => {
    const result = tablesAsLists("| A | B |\n|---|---|\n| x | y |\n\nAfter the table.");
    expect(result).toMatch(/- \*\*x\*\*: B: y\n\n+After the table\./);
  });
});

describe("trimCodeBlockEnds", () => {
  it("drops the line break at the end of a code block", () => {
    const html = '<pre><code class="language-rust">let a = 1;\nlet b = 2;\n</code></pre>';
    expect(trimCodeBlockEnds(html)).toBe('<pre><code class="language-rust">let a = 1;\nlet b = 2;</code></pre>');
  });

  it("keeps line breaks inside the code and leaves other HTML alone", () => {
    const html = "<p>a\n</p><pre><code>one\n\ntwo\n\n</code></pre>";
    expect(trimCodeBlockEnds(html)).toBe("<p>a\n</p><pre><code>one\n\ntwo</code></pre>");
  });
});
