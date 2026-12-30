import { useReactFlow } from "@xyflow/react";
import { useCallback, useEffect, type DragEvent } from "react";
import { rectOf } from "../board/cards";
import { union } from "../board/geometry";
import { useApp } from "../state/store";
import { addFiles } from "../storage/photos";
import { useCanvasView } from "./useCanvasView";

const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer.types.includes("Files");

/** Adds pictures in free places near the middle of the view, and makes sure that they are seen. */
export function useAddFiles(): (files: File[]) => void {
  const view = useCanvasView();
  return useCallback(
    async (files) => {
      const ids = await addFiles(files, view.center(), { avoidOthers: true });
      const { board } = useApp.getState();
      const boxes = ids.flatMap((id) => rectOf(board, id) ?? []);
      if (boxes.length > 0) view.follow(boxes.reduce(union));
    },
    [view],
  );
}

/** Picture files that are dropped on the canvas or pasted. Gives what the canvas has to listen to. */
export function useFiles() {
  const { screenToFlowPosition } = useReactFlow();
  const add = useAddFiles();

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      const target = event.target instanceof Element ? event.target : null;
      // In a text field pasting belongs to the field, and a dialog lies over the canvas.
      if (files.length === 0 || target?.closest("input, textarea")) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      add(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [add]);

  return {
    onDragOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDrop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      const at = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      void addFiles([...event.dataTransfer.files], at);
    },
  };
}
