import { useEffect } from "react";
import { groupIdOf } from "../board/cards";
import { isField } from "../browser";
import { useCanvasView } from "../canvas/useCanvasView";
import {
  addNote,
  connectNotes,
  deleteSelection,
  groupSelection,
  redo,
  removeSelectionFromGroup,
  reverse,
  select,
  selectAll,
  selectedArrowIds,
  selectedGroupIds,
  selectedItemIds,
  showLarge,
  startEditing,
  toggleCollapsed,
  toggleDirected,
  undo,
  useApp,
} from "../state/store";
import { openHelp } from "./Help";
import { focusSearch } from "./Search";

/** The list shown in the help window. Keep it in step with the handler below. */
export const shortcuts: [keys: string, action: string][] = [
  ["N", "New note"],
  ["Ctrl + F", "Search the titles"],
  ["Enter", "Write in the selected note, or name the photo or group"],
  ["V", "Show the selected photo large"],
  ["Ctrl + C", "Copy the selected notes and photos"],
  ["Ctrl + V", "Paste at the mouse: these, a copied text as a note, or a copied picture as a photo"],
  ["Esc", "Finish writing, give up a new arrow, or select nothing"],
  ["Ctrl + B", "Bold, while writing the text of a note"],
  ["Ctrl + I", "Italic, while writing the text of a note"],
  ["Enter in a list", "Next item; in an empty item it ends the list"],
  ["Delete", "Delete what is selected; what is in a group stays"],
  ["Ctrl + G", "Group the selected notes and photos"],
  ["Ctrl + Shift + G", "Take the selected notes and photos out of their group"],
  ["C", "Collapse or expand the selected group"],
  ["L", "Connect the two selected notes or photos"],
  ["D", "Switch the selected arrow between directed and undirected"],
  ["R", "Reverse the selected arrow"],
  ["Ctrl + Z", "Undo; right after typing the signs of a format, see them again"],
  ["Ctrl + Y", "Redo"],
  ["Arrow keys", "Move the selected notes and photos"],
  ["Ctrl + A", "Select all notes and photos"],
  ["Ctrl + 0", "Show everything"],
  ["Ctrl + + / −", "Zoom in or out"],
  ["?", "Show this list"],
];

/** What board/markup.ts reads in the text of a note. */
export const formats: [signs: string, look: string][] = [
  ["# Text", "Heading, with ## and ### for smaller ones"],
  ["**text**", "Bold"],
  ["*text* or _text_", "Italic"],
  ["~~text~~", "Strikethrough"],
  ["- text", "Item of a list"],
  ["- [ ] text", "Item of a checklist, and - [x] for a ticked one"],
];

export const mouseTips: [gesture: string, action: string][] = [
  ["Double-click the canvas", "New note at that place"],
  ["Double-click a note", "Write in it"],
  ["Double-click formatted text", "While writing: see the signs of this format"],
  ["Click a checklist box", "Tick or untick it"],
  ["Drop pictures on the canvas", "Add photos: JPG, PNG, WebP or GIF"],
  ["Double-click a photo", "See it large, or write its title on the lower border"],
  ["Drag the corner of a photo", "Change its size"],
  ["Drag a photo onto a note", "Stick it to the note; drag it away to take it off"],
  ["Drag a dot on the edge of a note", "Connect it with another note, or move their arrow"],
  ["Drag a note or photo into a group", "Add it to the group"],
  ["Drag the name of a group", "Move everything in it"],
  ["Drag the canvas", "Look around"],
  ["Wheel", "Zoom, or scroll the text of the selected note"],
  ["Shift + drag", "Select the notes and photos in a box"],
  ["Ctrl + click", "Add a note or photo to the selection"],
];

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
      const typing = isField(event.target);

      if (command) {
        if (key === "f") return focusSearch;
        if (key === "0") return view.showAll;
        if (key === "+" || key === "=") return view.zoomIn;
        if (key === "-") return view.zoomOut;
        // Inside a text field these keys belong to the field.
        if (typing) return;
        if (key === "z") return event.shiftKey ? redo : undo;
        if (key === "y") return redo;
        if (key === "a") return selectAll;
        if (key === "g") return event.shiftKey ? removeSelectionFromGroup : groupSelection;
        return;
      }

      if (typing) return;
      // A click on a button takes the focus from an open note. What is typed then is
      // meant for the note and must not delete it or do anything else to the canvas.
      // Only N works once the open note was moved out of view: it cannot be meant for the note.
      const { editing } = useApp.getState();
      const isNew = key === "n" && !(editing && view.isDrawn(editing.id));
      if (editing && !isNew && (key.length === 1 || key === "Delete" || key === "Backspace")) return;
      if (isNew) return () => addNote(view.center(), { avoidOthers: true });
      if (key === "?") return openHelp;
      if (key === "Delete" || key === "Backspace") return deleteSelection;
      if (key === "Escape") return () => select([]);

      const items = selectedItemIds(useApp.getState());
      const groups = selectedGroupIds(useApp.getState());
      const [first, second] = items;
      const only = items.length + groups.length === 1 ? (first ?? groups[0]) : undefined;
      if (key === "Enter" && only) {
        const onButton = (event.target as Element).closest("button, a, summary");
        return onButton ? undefined : () => startEditing(only);
      }
      const { board } = useApp.getState();
      if (key === "v" && only && board.photos[only]) return () => showLarge(only);
      if (key === "c" && only) {
        const group = groups[0] ?? groupIdOf(board, only);
        return group ? () => toggleCollapsed(group) : undefined;
      }
      if (key === "l" && first && second && items.length === 2) {
        return () => connectNotes(first, second);
      }
      const [arrow, ...otherArrows] = selectedArrowIds(useApp.getState());
      if (arrow && otherArrows.length === 0 && items.length + groups.length === 0) {
        if (key === "d") return () => toggleDirected(arrow);
        if (key === "r") return () => reverse(arrow);
      }
      return;
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view]);
}
