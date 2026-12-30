import { useEffect } from "react";
import { copyOf } from "../board/copies";
import { paste, selectedItemIds, useApp } from "../state/store";
import { COPY_TYPE, readCopy, writeCopy } from "../storage/clipboard";
import { useCanvasView } from "./useCanvasView";
import { useAddFiles } from "./useFiles";

/** In a text field the clipboard belongs to the field, and a dialog lies over the canvas. */
function isElsewhere({ target }: ClipboardEvent): boolean {
  const isField = target instanceof Element && target.closest("input, textarea, [contenteditable]");
  return Boolean(isField || document.querySelector("dialog[open]"));
}

/** Some texts on the page can be selected, such as the message of an error. */
function hasSelectedText(): boolean {
  return Boolean(window.getSelection()?.toString());
}

/**
 * Copies the selected notes and photos and pastes them, and picture files, on the canvas.
 * With the events of the browser it needs no other access to the clipboard, and what was
 * copied last is pasted, here or in another program.
 */
export function useClipboard(): void {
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
        paste(copy, view.center());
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
  }, [view, addFiles]);
}
