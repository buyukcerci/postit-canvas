import { useReactFlow } from "@xyflow/react";
import { useEffect, useRef, type PointerEvent } from "react";
import { copyOf } from "../board/copies";
import type { Point } from "../board/types";
import { paste, selectedItemIds, useApp } from "../state/store";
import { COPY_TYPE, readCopy, writeCopy } from "../storage/clipboard";
import { useCanvasView } from "./useCanvasView";
import { useAddFiles } from "./useFiles";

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
 * Copies the selected notes and photos and pastes them, and picture files, on the canvas.
 * With the events of the browser it needs no other access to the clipboard, and what was
 * copied last is pasted, here or in another program. Gives what the canvas has to listen to,
 * because these events do not say where the mouse is.
 */
export function useClipboard() {
  const { screenToFlowPosition } = useReactFlow();
  /** Where the mouse is in the window, while it is over the canvas. */
  const mouse = useRef<Point | null>(null);
  const view = useCanvasView();
  const addFiles = useAddFiles();

  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => {
      if (!event.clipboardData || isElsewhere(event) || hasSelectedText()) return;
      const state = useApp.getState();
      const copy = copyOf(state.board, selectedItemIds(state));
      if (!copy) return;
      event.preventDefault();
      event.clipboardData.setData(COPY_TYPE, writeCopy(copy));
    };

    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || isElsewhere(event)) return;
      const copy = hasSelectedText() ? null : readCopy(data.getData(COPY_TYPE));
      if (copy) {
        event.preventDefault();
        paste(copy, mouse.current ? screenToFlowPosition(mouse.current) : view.center());
        return;
      }
      const files = [...data.files];
      if (files.length === 0) return;
      event.preventDefault();
      addFiles(files);
    };

    window.addEventListener("copy", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, [view, addFiles, screenToFlowPosition]);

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
