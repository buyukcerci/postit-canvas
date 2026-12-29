import { useEffect } from "react";
import { useCanvasView } from "../canvas/useCanvasView";
import {
  addNote,
  deleteSelection,
  redo,
  select,
  selectedNoteIds,
  startEditing,
  undo,
  useApp,
} from "../state/store";
import { openHelp } from "./Help";

/** The list shown in the help window. Keep it in step with the handler below. */
export const shortcuts: [keys: string, action: string][] = [
  ["N", "New note"],
  ["Enter", "Write in the selected note"],
  ["Esc", "Finish writing, or select nothing"],
  ["Delete", "Delete what is selected"],
  ["Ctrl + Z", "Undo"],
  ["Ctrl + Y", "Redo"],
  ["Arrow keys", "Move the selected notes"],
  ["Ctrl + A", "Select all notes"],
  ["Ctrl + 0", "Show everything"],
  ["Ctrl + + / −", "Zoom in or out"],
  ["?", "Show this list"],
];

export const mouseTips: [gesture: string, action: string][] = [
  ["Double-click the canvas", "New note at that place"],
  ["Double-click a note", "Write in it"],
  ["Drag the canvas", "Look around"],
  ["Wheel", "Zoom, or scroll the text of the selected note"],
  ["Shift + drag", "Select the notes in a box"],
  ["Ctrl + click", "Add a note to the selection"],
];

function isTyping(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, [contenteditable]") !== null;
}

export function useShortcuts(): void {
  const view = useCanvasView();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.isComposing) return;
      if (document.querySelector("dialog[open]")) return;
      const action = findAction(event);
      if (!action) return;
      event.preventDefault();
      action();
    };

    const findAction = (event: KeyboardEvent): (() => void) | undefined => {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const command = event.ctrlKey || event.metaKey;
      const typing = isTyping(event.target);

      if (command) {
        if (key === "0") return view.showAll;
        if (key === "+" || key === "=") return view.zoomIn;
        if (key === "-") return view.zoomOut;
        // Inside a text field these keys belong to the field.
        if (typing) return;
        if (key === "z") return event.shiftKey ? redo : undo;
        if (key === "y") return redo;
        if (key === "a") return () => select(Object.keys(useApp.getState().board.notes));
        return;
      }

      if (typing) return;
      if (key === "n") return () => addNote(view.center(), { avoidOthers: true });
      if (key === "?") return openHelp;
      if (key === "Delete" || key === "Backspace") return deleteSelection;
      if (key === "Escape") return () => select([]);
      if (key === "Enter" && !(event.target as Element).closest("button, a, summary")) {
        const [id, ...others] = selectedNoteIds(useApp.getState());
        if (id && others.length === 0) return () => startEditing(id);
      }
      return;
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view]);
}
