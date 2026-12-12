import type { Editor } from "@tiptap/react";
import { Bold, Code, Heading2, ImagePlus, Italic, List, ListOrdered, TextQuote } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

/**
 * Where an answer goes in the note: after the top-level block the cursor is
 * in once the student has written in the note, otherwise at the end. An empty
 * paragraph there is replaced rather than left above the answer.
 */
export function insertionRange(editor: Editor, atCursor: boolean): { from: number; to: number } {
  const { doc, selection } = editor.state;
  const index = atCursor ? selection.$to.index(0) : doc.childCount - 1;
  const block = doc.maybeChild(index);
  let start = 0;
  for (let i = 0; i < index; i++) start += doc.child(i).nodeSize;
  if (!block) return { from: doc.content.size, to: doc.content.size };
  if (block.type.name === "paragraph" && block.content.size === 0) return { from: start, to: start + block.nodeSize };
  const end = start + block.nodeSize;
  return { from: end, to: end };
}

export function Toolbar({ editor, onImage }: { editor: Editor; onImage(): void }) {
  // re-render when the selection moves so the pressed states stay right
  const [, setTick] = useState(0);
  useEffect(() => {
    const update = () => setTick((n) => n + 1);
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor]);

  const tool = (label: string, active: boolean, run: () => void, icon: ReactNode) => (
    <button
      type="button"
      className={`tool${active ? " is-active" : ""}`}
      aria-label={label}
      aria-pressed={active}
      title={label}
      onMouseDown={(event) => event.preventDefault()}
      onClick={run}
    >
      {icon}
    </button>
  );

  const chain = () => editor.chain().focus();
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatting">
      {tool("Heading", editor.isActive("heading", { level: 2 }), () => chain().toggleHeading({ level: 2 }).run(), <Heading2 size={16} />)}
      {tool("Bold", editor.isActive("bold"), () => chain().toggleBold().run(), <Bold size={15} />)}
      {tool("Italic", editor.isActive("italic"), () => chain().toggleItalic().run(), <Italic size={15} />)}
      {tool("Bulleted list", editor.isActive("bulletList"), () => chain().toggleBulletList().run(), <List size={16} />)}
      {tool("Numbered list", editor.isActive("orderedList"), () => chain().toggleOrderedList().run(), <ListOrdered size={16} />)}
      {tool("Quote", editor.isActive("blockquote"), () => chain().toggleBlockquote().run(), <TextQuote size={16} />)}
      {tool("Code", editor.isActive("codeBlock"), () => chain().toggleCodeBlock().run(), <Code size={15} />)}
      <span className="toolbar-gap" />
      <button type="button" className="tool is-wide" onMouseDown={(event) => event.preventDefault()} onClick={onImage}>
        <ImagePlus size={16} />
        Add image
      </button>
    </div>
  );
}
