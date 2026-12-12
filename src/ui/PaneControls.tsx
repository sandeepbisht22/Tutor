import { FileText, Globe, MessageCircle, type LucideIcon } from "lucide-react";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { shownList, type Pane, type ShownPanes } from "./notePanes";

const PANES: { pane: Pane; label: string; icon: LucideIcon }[] = [
  { pane: "chat", label: "Chat", icon: MessageCircle },
  { pane: "web", label: "Web", icon: Globe },
  { pane: "note", label: "Note", icon: FileText },
];

interface SwitchProps {
  shown: ShownPanes;
  onToggle(pane: Pane): void;
}

/** Chat, Web and Note: each shows or hides its pane. One always stays. */
export function PaneSwitch({ shown, onToggle }: SwitchProps) {
  const only = shownList(shown).length === 1;
  return (
    <div className="segmented view-switch" role="group" aria-label="Panes">
      {PANES.map(({ pane, label, icon: Icon }) => {
        const on = shown[pane];
        const locked = on && only;
        return (
          <button
            key={pane}
            type="button"
            className={`segment${on ? " is-selected" : ""}`}
            aria-pressed={on}
            aria-disabled={locked || undefined}
            title={locked ? `${label} stays while it is the only pane` : on ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
            onClick={() => !locked && onToggle(pane)}
          >
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        );
      })}
    </div>
  );
}

interface DividerProps {
  /** e.g. "Chat width" */
  label: string;
  width: number;
  /** the pointer is at x, in the window's pixels */
  onDrag(clientX: number): void;
  /** an arrow key: make the pane wider (1) or narrower (-1) */
  onStep(direction: 1 | -1): void;
  /** a double click: back to the pane's usual width */
  onReset(): void;
}

/** The line between two panes; drag it, or focus it and use the arrow keys. */
export function PaneDivider({ label, width, onDrag, onStep, onReset }: DividerProps) {
  const dragging = useRef(false);
  const end = () => {
    dragging.current = false;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") onStep(-1);
    else if (event.key === "ArrowRight") onStep(1);
    else return;
    event.preventDefault();
  };
  return (
    <div
      className="note-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
        dragging.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => dragging.current && onDrag(event.clientX)}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
