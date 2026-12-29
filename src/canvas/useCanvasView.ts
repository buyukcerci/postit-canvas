import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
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
      showAll: () => void flow.fitView({ padding: 0.1, maxZoom: 1, duration: 250 }),
      zoomIn: () => void flow.zoomIn({ duration: 150 }),
      zoomOut: () => void flow.zoomOut({ duration: 150 }),
    }),
    [flow],
  );
}
