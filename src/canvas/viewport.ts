import type { Viewport } from "@xyflow/react";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2;

/** Where the user was looking. A convenience only, so it lives outside the notes file. */
const KEY = "viewport";

export function loadViewport(): Viewport {
  try {
    const { x, y, zoom } = JSON.parse(localStorage.getItem(KEY) ?? "null") as Viewport;
    if ([x, y, zoom].every(Number.isFinite) && zoom > 0) return { x, y, zoom };
  } catch {
    // Nothing stored yet, or not readable: start at the origin.
  }
  return { x: 0, y: 0, zoom: 1 };
}

export function saveViewport(viewport: Viewport): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(viewport));
  } catch {
    // The next start simply begins at the last stored place.
  }
}
