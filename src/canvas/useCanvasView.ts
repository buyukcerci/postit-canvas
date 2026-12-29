import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { NOTE_HEIGHT, NOTE_WIDTH } from "../board/geometry";
import type { Point } from "../board/types";

/** What the bars and shortcuts around the canvas need to know about the view. */
export function useCanvasView() {
  const flow = useReactFlow();
  return useMemo(
    () => ({
      center(): Point {
        const box = document.querySelector(".canvas")!.getBoundingClientRect();
        return flow.screenToFlowPosition({
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
        });
      },
      /** Moves the canvas until the note is in the middle, close enough to read. */
      showNote(note: Point): void {
        void flow.setCenter(note.x + NOTE_WIDTH / 2, note.y + NOTE_HEIGHT / 2, {
          zoom: Math.max(flow.getZoom(), 0.8),
          duration: 300,
        });
      },
      showAll: () => void flow.fitView({ padding: 0.1, maxZoom: 1, duration: 250 }),
      zoomIn: () => void flow.zoomIn({ duration: 150 }),
      zoomOut: () => void flow.zoomOut({ duration: 150 }),
    }),
    [flow],
  );
}
