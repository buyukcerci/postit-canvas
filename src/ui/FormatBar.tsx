import { useReactFlow } from "@xyflow/react";
import { useEffect, useRef, type ReactNode } from "react";
import { noteRect } from "../board/geometry";
import type { Format } from "../board/markupEdits";
import { format, useFormats, type AtCursor } from "../canvas/textField";
import { useApp } from "../state/store";
import { BoldIcon, ChecklistIcon, HeadingIcon, ItalicIcon, ListIcon, StrikeIcon } from "./icons";

const buttons: { format: Format; name: string; keys?: string; icon: ReactNode }[] = [
  { format: "bold", name: "Bold", keys: "Ctrl+B", icon: <BoldIcon /> },
  { format: "italic", name: "Italic", keys: "Ctrl+I", icon: <ItalicIcon /> },
  { format: "strike", name: "Strikethrough", icon: <StrikeIcon /> },
  { format: "heading", name: "Heading", icon: <HeadingIcon /> },
  { format: "list", name: "List", icon: <ListIcon /> },
  { format: "check", name: "Checklist", icon: <ChecklistIcon /> },
];

const MARGIN = 12;
/** Windows takes two clicks with at most this much time between them for a double-click. */
const DOUBLE_CLICK_MS = 500;

/** The formats for the text of a note, in the place of the selection bar while the text is being written. */
export function FormatBar() {
  const atCursor = useFormats();
  const id = useApp((state) => state.editing?.id);
  return id && atCursor ? <Bar noteId={id} {...atCursor} /> : null;
}

function Bar({ noteId, isPlain, formats }: AtCursor & { noteId: string }) {
  const root = useRef<HTMLDivElement>(null);
  const flow = useReactFlow();

  // The bar must not lie on the note, where the tags and the last lines are.
  useEffect(() => {
    const makeRoom = () => {
      const note = useApp.getState().board.notes[noteId];
      if (!note || !root.current) return;
      const { x, y, zoom } = flow.getViewport();
      const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
      const rect = noteRect(note);
      const bottom = canvas.top + y + (rect.y + rect.height) * zoom;
      const hidden = bottom + MARGIN - root.current.getBoundingClientRect().top;
      if (hidden > 0) void flow.setViewport({ x, y: y - hidden, zoom });
    };
    if (!document.querySelector('[data-field="body"]:active')) return makeRoom();

    // Text that moves away under a pressed mouse button would be selected, and between the
    // two clicks of a double-click the second one would meet something else.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const listening = new AbortController();
    const wait = () => clearTimeout(timer);
    const goOn = () => {
      wait();
      timer = setTimeout(() => {
        listening.abort();
        makeRoom();
      }, DOUBLE_CLICK_MS);
    };
    const options = { capture: true, signal: listening.signal };
    window.addEventListener("pointerdown", wait, options);
    window.addEventListener("pointerup", goOn, options);
    window.addEventListener("pointercancel", goOn, options);
    return () => {
      wait();
      listening.abort();
    };
  }, [noteId, flow]);

  return (
    <div
      ref={root}
      className="selection-bar format-bar"
      role="toolbar"
      aria-label="Format"
      // The text field keeps the keyboard and its selection.
      onMouseDown={(event) => event.preventDefault()}
    >
      {buttons.map(({ format: name, ...button }) => (
        <button
          key={name}
          className="icon-button"
          tabIndex={-1}
          disabled={isPlain}
          aria-label={button.name}
          aria-pressed={formats.includes(name)}
          title={button.keys ? `${button.name} (${button.keys})` : button.name}
          onClick={() => format(name)}
        >
          {button.icon}
        </button>
      ))}
      {isPlain && <span className="format-note">No formats in a very long text</span>}
    </div>
  );
}
