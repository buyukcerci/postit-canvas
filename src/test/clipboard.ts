import { createEvent, fireEvent } from "@testing-library/react";

/** What a program has put on the clipboard. The real one is never used. */
export class FakeClipboard {
  data: Record<string, string> = {};
  files: File[] = [];
  getData = (type: string) => this.data[type] ?? "";
  setData = (type: string, text: string) => void (this.data[type] = text);
}

/** Ctrl+C with the focus on the target. Null when the clipboard stays as it is. */
export function copyFrom(target: Element = document.body): FakeClipboard | null {
  const clipboardData = new FakeClipboard();
  const event = createEvent.copy(target, { clipboardData });
  fireEvent(target, event);
  return event.defaultPrevented ? clipboardData : null;
}

/** Ctrl+V with the focus on the target. Tells whether the app has taken it. */
export function pasteTo(clipboardData: Partial<FakeClipboard>, target: Element = document.body): boolean {
  const event = createEvent.paste(target, { clipboardData: Object.assign(new FakeClipboard(), clipboardData) });
  fireEvent(target, event);
  return event.defaultPrevented;
}
