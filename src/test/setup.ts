import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { initialState, useApp } from "../state/store";

/** What the browser answers when the page asks for the look of the system. */
export function systemLook(look: "light" | "dark"): typeof window.matchMedia {
  return (query) =>
    ({
      matches: query.includes(look),
      addEventListener() {},
      removeEventListener() {},
    }) as unknown as MediaQueryList;
}

// jsdom has no layout. React Flow needs a size for the canvas and these browser parts.
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;

const size = { offsetWidth: 1200, offsetHeight: 800 };
for (const [name, value] of Object.entries(size)) {
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
}
HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  // The bar lies at the bottom of the canvas and must not seem to cover all of it.
  return this.matches(".format-bar") ? new DOMRect(490, 736, 220, 46) : new DOMRect(0, 0, 1200, 800);
};
globalThis.DOMRect ??= class {
  constructor(
    public x = 0,
    public y = 0,
    public width = 0,
    public height = 0,
  ) {}
  get left() {
    return this.x;
  }
  get top() {
    return this.y;
  }
  get right() {
    return this.x + this.width;
  }
  get bottom() {
    return this.y + this.height;
  }
} as unknown as typeof DOMRect;
// CodeMirror takes jsdom for Safari and works around its flaws with what jsdom does not have.
Object.defineProperty(navigator, "vendor", { value: "Google Inc." });
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
InputEvent.prototype.getTargetRanges ??= () => [];
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
// jsdom hides every element with this attribute, also an open one.
HTMLElement.prototype.showPopover ??= function (this: HTMLElement) {
  this.removeAttribute("popover");
};

// jsdom cannot tell where the cursor is in a shadow tree, so nothing would be typed there.
window.addEventListener("keypress", (event) => {
  const target = event.composedPath()[0];
  if (!(target instanceof HTMLElement) || !target.matches(".cm-content")) return;
  event.preventDefault();
  const typed = { inputType: "insertText", data: event.key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new InputEvent("beforeinput", typed));
});

beforeEach(() => {
  delete document.documentElement.dataset.look;
  window.matchMedia = systemLook("light");
  localStorage.clear();
  useApp.setState({ ...initialState, phase: { status: "ready" } }, true);
});

afterEach(cleanup);
