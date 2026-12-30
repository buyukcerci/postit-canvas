import { useReactFlow } from "@xyflow/react";
import { useMemo } from "react";
import { centerOf, overlaps, union } from "../board/geometry";
import type { Point, Rect } from "../board/types";
import { MIN_ZOOM } from "./viewport";

const MARGIN = 20;

/** How far a stretch has to move to lie between 0 and `space`. Its start wins when it is too long. */
function shiftInto(start: number, length: number, space: number): number {
  if (start >= 0 && start + length <= space) return 0;
  const latest = space - MARGIN - length;
  return Math.max(MARGIN, Math.min(start, latest)) - start;
}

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
      /** Whether any part of a note or group is in view. Nothing else is on the page. */
      isDrawn(id: string): boolean {
        const nodes = document.querySelectorAll<HTMLElement>(".react-flow__node");
        return [...nodes].some((node) => node.dataset.id === id);
      },
      /** Moves the canvas until the note or photo is in the middle, close enough to read. */
      showItem(box: Rect): void {
        const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
        const { x, y } = centerOf(box);
        const fit = Math.min(canvas.width / box.width, canvas.height / box.height) / 1.2;
        void flow.setCenter(x, y, {
          zoom: Math.max(flow.getZoom(), Math.min(0.8, fit)),
          duration: 300,
        });
      },
      /** Moves the canvas just as far as needed to see the whole box, and at once. */
      bringIntoView(box: Rect): void {
        const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
        const { x, y, zoom } = flow.getViewport();
        const next = {
          x: x + shiftInto(x + box.x * zoom, box.width * zoom, canvas.width),
          y: y + shiftInto(y + box.y * zoom, box.height * zoom, canvas.height),
          zoom,
        };
        if (next.x !== x || next.y !== y) void flow.setViewport(next);
      },
      /**
       * Moves the canvas to something that is out of view now. When at least half of what
       * could be seen of it at once is in view, the canvas stays.
       */
      follow(box: Rect): void {
        const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
        const { x, y, zoom } = flow.getViewport();
        const [left, top] = [x + box.x * zoom, y + box.y * zoom];
        const [width, height] = [box.width * zoom, box.height * zoom];
        const across = Math.min(left + width, canvas.width) - Math.max(left, 0);
        const down = Math.min(top + height, canvas.height) - Math.max(top, 0);
        const most = Math.min(width, canvas.width) * Math.min(height, canvas.height);
        const seen = Math.max(across, 0) * Math.max(down, 0);
        if (seen < most / 2) this.bringIntoView(box);
      },
      /**
       * Moves the canvas to the boxes when nothing of them is in view, or to the first one
       * when they do not fit into it together.
       */
      findAgain(boxes: Rect[]): void {
        const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
        const { x, y, zoom } = flow.getViewport();
        const inView = { x: -x / zoom, y: -y / zoom, width: canvas.width / zoom, height: canvas.height / zoom };
        if (boxes.length === 0 || boxes.some((box) => overlaps(box, inView))) return;
        const all = boxes.reduce(union);
        const fits = all.width <= inView.width && all.height <= inView.height;
        this.bringIntoView(fits ? all : boxes[0]!);
      },
      /** Moves and zooms the canvas until the whole box fits. */
      showBox(box: Rect): void {
        const canvas = document.querySelector(".canvas")!.getBoundingClientRect();
        const { x, y } = centerOf(box);
        const fit = Math.min(canvas.width / box.width, canvas.height / box.height) / 1.2;
        void flow.setCenter(x, y, { zoom: Math.max(MIN_ZOOM, Math.min(1, fit)), duration: 300 });
      },
      showAll: () => void flow.fitView({ padding: 0.1, maxZoom: 1, duration: 250 }),
      zoomIn: () => void flow.zoomIn({ duration: 150 }),
      zoomOut: () => void flow.zoomOut({ duration: 150 }),
    }),
    [flow],
  );
}
