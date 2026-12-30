import { useReactFlow } from "@xyflow/react";
import { useEffect, useRef, type PointerEvent } from "react";
import { rectOf } from "../board/cards";
import { copyOf } from "../board/copies";
import { centerOf, union } from "../board/geometry";
import { hiddenIn } from "../board/groups";
import type { Point } from "../board/types";
import { paste, selectedItemIds, useApp } from "../state/store";
import { asText, COPY_TYPE, fromText, readCopy, writeCopy } from "../storage/clipboard";
import { addFiles } from "../storage/photos";
import { useCanvasView } from "./useCanvasView";

function isField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("input, textarea, [contenteditable]") !== null;
}

/** In a text field the clipboard belongs to the field, and a dialog lies over the canvas. */
function isElsewhere({ target }: ClipboardEvent): boolean {
  return isField(target) || document.querySelector("dialog[open]") !== null;
}

/** Some texts on the page can be selected, such as the message of an error. */
function hasSelectedText(): boolean {
  const selection = window.getSelection();
  // What was selected in a field that has lost the focus is in the text, but in no range.
  return selection !== null && !selection.isCollapsed && selection.toString() !== "";
}

/**
 * Copies the selected notes and photos, and pastes them, texts and picture files on the canvas.
 * With the events of the browser it needs no other access to the clipboard, and what was
 * copied last is pasted, here or in another program. Gives what the canvas has to listen to,
 * because these events do not say where the mouse is.
 */
export function useClipboard() {
  const { screenToFlowPosition } = useReactFlow();
  /** Where the mouse is in the window, while it is over the canvas. */
  const mouse = useRef<Point | null>(null);
  const view = useCanvasView();

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData || isElsewhere(event) || hasSelectedText()) return;
      const state = useApp.getState();
      const copy = copyOf(state.board, selectedItemIds(state));
      if (!copy) return;
      event.preventDefault();
      event.clipboardData.setData(COPY_TYPE, writeCopy(copy));
      const text = asText(copy);
      if (text) event.clipboardData.setData("text/plain", text);
    };

    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || isElsewhere(event)) return;
      const place = mouse.current ? screenToFlowPosition(mouse.current) : view.center();
      // Some programs, such as Excel, give a picture of the text as well. The text wins.
      const copy = readCopy(data.getData(COPY_TYPE)) ?? fromText(data.getData("text/plain"));
      if (copy) {
        if (hasSelectedText()) return;
        event.preventDefault();
        follow(paste(copy, place), place);
        return;
      }
      const files = [...data.files];
      if (files.length === 0) return;
      event.preventDefault();
      void addFiles(files, place, { offOthers: true }).then((ids) => follow(ids, place));
    };

    /** What could not stay at its place is still to be seen. In a collapsed group the group is. */
    const follow = (ids: string[], place: Point) => {
      const { board } = useApp.getState();
      const boxes = ids.flatMap((id) => (hiddenIn(board, id) ? [] : (rectOf(board, id) ?? [])));
      if (boxes.length === 0) return;
      const box = boxes.reduce(union);
      const middle = centerOf(box);
      if (Math.hypot(middle.x - place.x, middle.y - place.y) > 1) view.follow(box);
    };

    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [view, screenToFlowPosition]);

  return {
    onPointerMove({ clientX, clientY }: PointerEvent) {
      mouse.current = { x: clientX, y: clientY };
    },
    onPointerDown() {
      // The browser leaves a text selected when the canvas is clicked, and then the keys would
      // go on belonging to that text.
      if (hasSelectedText()) window.getSelection()?.removeAllRanges();
    },
    onPointerLeave() {
      mouse.current = null;
    },
  };
}
