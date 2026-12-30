import { useReactFlow, type OnConnectEnd, type OnConnectStart } from "@xyflow/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rectOf } from "../board/cards";
import { nearestSide } from "../board/geometry";
import type { Side } from "../board/types";
import { connectNotes, useApp } from "../state/store";
import { nodeAt } from "./NewArrow";

/** Pulling an arrow out of a dot, until the mouse button is released or Esc is pressed. */
export function useNewArrow() {
  const { screenToFlowPosition } = useReactFlow();
  const [startSide, setStartSide] = useState<Side | null>(null);
  // React Flow goes on with the handlers from the start of the drag, and those see only this.
  const draggedSide = useRef<Side | null>(null);
  const isCancelled = useRef(false);

  const onConnectStart: OnConnectStart = useCallback((event) => {
    const dot = (event.target as Element).closest<HTMLElement>("[data-handlepos]");
    draggedSide.current = (dot?.dataset.handlepos as Side | undefined) ?? null;
    isCancelled.current = false;
    setStartSide(draggedSide.current);
  }, []);

  // The end can be anywhere on a note or photo, so the user does not have to aim at one of the dots.
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, { fromNode }) => {
      const from = draggedSide.current;
      draggedSide.current = null;
      setStartSide(null);
      if (isCancelled.current) return;
      const { clientX: x, clientY: y } = "changedTouches" in event ? event.changedTouches[0]! : event;
      const id = nodeAt({ x, y });
      if (!fromNode || !id) return;
      const rect = rectOf(useApp.getState().board, id);
      const to = rect ? nearestSide(rect, screenToFlowPosition({ x, y })) : null;
      connectNotes(fromNode.id, id, { from, to });
    },
    [screenToFlowPosition],
  );

  useEffect(() => {
    if (!startSide) return;
    // Before anything else hears of the key: it is only meant for the arrow, not for the selection.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      stop(event);
      isCancelled.current = true;
      // React Flow has no way to give up an arrow, but it listens here for the end of the pull.
      document.dispatchEvent(new MouseEvent("mouseup"));
      ignoreRest();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [startSide]);

  return { startSide, onConnectStart, onConnectEnd };
}

function stop(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * After Esc the key and the mouse button are still held. Neither the repeated key nor the
 * click that the browser makes of the release may change the selection.
 */
function ignoreRest(): void {
  const key = new AbortController();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && event.repeat) stop(event);
    else key.abort();
  };
  window.addEventListener("keydown", onKeyDown, { capture: true, signal: key.signal });

  const mouse = new AbortController();
  const options = { capture: true, signal: mouse.signal };
  window.addEventListener("click", stop, options);
  // The click comes right after the release, if there is one.
  window.addEventListener("mouseup", () => setTimeout(() => mouse.abort()), options);
  window.addEventListener("mousedown", () => mouse.abort(), options);
}
