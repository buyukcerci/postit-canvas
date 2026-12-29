import { createEvent, fireEvent } from "@testing-library/react";
import type { Point } from "../board/types";

type MouseEventName = "mouseDown" | "mouseMove" | "mouseUp";

/** Drags with the mouse from one place on the screen to another. `hold` hears the mouse meanwhile. */
export function drag(
  target: Element,
  from: Point,
  to: Point,
  hold: Element | Window = window,
): void {
  const send = (name: MouseEventName, element: Element | Window, { x, y }: Point) => {
    const event = createEvent[name](element, { clientX: x, clientY: y, button: 0 });
    // The drag code listens on event.view, which jsdom does not accept from outside.
    Object.defineProperty(event, "view", { value: window });
    fireEvent(element, event);
  };
  send("mouseDown", target, from);
  // The first move only gets over the threshold that tells a drag from a click.
  send("mouseMove", hold, { x: from.x + 5, y: from.y });
  send("mouseMove", hold, to);
  send("mouseUp", hold, to);
}
