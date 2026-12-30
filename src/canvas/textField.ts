import { useSyncExternalStore, type KeyboardEvent } from "react";
import {
  enterKey,
  formatsAt,
  takeEnterBack,
  toggleFormat,
  type Edit,
  type Entered,
  type Format,
} from "../board/markupEdits";
import { searchKey } from "../board/text";

/** The field with the text of the open note, as long as it has the keyboard. */
function activeField(): HTMLTextAreaElement | null {
  const field = document.activeElement;
  return field instanceof HTMLTextAreaElement && field.dataset.field === "body" ? field : null;
}

const toField = ({ value, selectionStart, selectionEnd }: HTMLTextAreaElement) => ({
  text: value,
  start: selectionStart,
  end: selectionEnd,
});

/**
 * Changes the text like typing does, so that the field takes it back with
 * Ctrl+Z. Of all the ways to change a text field only this old command does that.
 */
function type(field: HTMLTextAreaElement, { from, to, insert, start, end }: Edit): void {
  if (from === to && !insert) return field.setSelectionRange(start, end);
  field.setSelectionRange(from, to);
  const isTyped = insert
    ? document.execCommand?.("insertText", false, insert)
    : document.execCommand?.("delete");
  if (!isTyped) {
    field.setRangeText(insert, from, to);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  field.setSelectionRange(start, end);
}

/**
 * Scrolls the field to the cursor. The browser does this after typing, but not after
 * a command or an undo, and it does not tell where the cursor is. So the text is laid
 * out a second time for a moment, in an element that can be measured.
 */
function showCursor(field: HTMLTextAreaElement): void {
  const { value, selectionEnd: cursor } = field;
  const lineEnd = value.indexOf("\n", cursor);
  const copy = document.createElement("div");
  copy.className = field.className;
  Object.assign(copy.style, {
    position: "absolute",
    visibility: "hidden",
    width: `${field.clientWidth}px`,
  });
  const rest = document.createElement("span");
  // The rest of the line is there too, because it decides where a long line is wrapped.
  rest.textContent = value.slice(cursor, lineEnd === -1 ? undefined : lineEnd) || "\u200b";
  copy.append(value.slice(0, cursor), rest);
  field.parentElement!.append(copy);
  const top = rest.offsetTop;
  const bottom = top + parseFloat(getComputedStyle(field).lineHeight);
  copy.remove();
  if (top < field.scrollTop) field.scrollTop = top;
  else if (bottom > field.scrollTop + field.clientHeight) field.scrollTop = bottom - field.clientHeight;
}

window.addEventListener("input", (event) => {
  const field = activeField();
  const isUndo = event instanceof InputEvent && event.inputType.startsWith("history");
  if (field && isUndo) showCursor(field);
});

// While an input method is at work, the text in the field is not finished.
let isComposing = false;
window.addEventListener("compositionstart", () => (isComposing = true));
for (const event of ["compositionend", "focusout"]) {
  window.addEventListener(event, () => (isComposing = false));
}

export function format(name: Format): void {
  const field = activeField();
  if (!field || isComposing) return;
  const edit = toggleFormat(toField(field), name);
  if (!edit) return;
  const { scrollTop } = field;
  type(field, edit);
  field.scrollTop = scrollTop;
}

/** What the last Enters did in a text, for a Backspace right after them. */
const enteredIn = new WeakMap<HTMLTextAreaElement, Entered[]>();
const MAX_ENTERED = 50;

function pressEnter(field: HTMLTextAreaElement): boolean {
  const before = toField(field);
  const edit = enterKey(before);
  if (!edit) return false;
  type(field, edit);
  const entered = [...(enteredIn.get(field) ?? []), { before, after: toField(field) }];
  enteredIn.set(field, entered.slice(-MAX_ENTERED));
  return true;
}

function pressBackspace(field: HTMLTextAreaElement): boolean {
  const back = takeEnterBack(toField(field), enteredIn.get(field) ?? []);
  if (!back) return false;
  type(field, back.edit);
  enteredIn.set(field, back.entered);
  return true;
}

/** The keys that do something else in the text of a note than in other fields. */
export function onTextKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
  if (event.nativeEvent.isComposing || event.altKey || event.shiftKey) return;
  if (event.ctrlKey || event.metaKey) {
    // On a Turkish keyboard the key with the I gives "ı".
    const name = ({ b: "bold", i: "italic" } as const)[searchKey(event.key)];
    if (!name) return;
    event.preventDefault();
    format(name);
  } else if (event.key === "Enter" || event.key === "Backspace") {
    const press = event.key === "Enter" ? pressEnter : pressBackspace;
    if (!press(event.currentTarget)) return;
    event.preventDefault();
    showCursor(event.currentTarget);
  }
}

const listeners = new Set<() => void>();

/** To be called when the field leaves the page, because the browser does not tell. */
export function fieldIsGone(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const events = ["focusin", "focusout", "selectionchange", "input"];
  for (const event of events) document.addEventListener(event, listener);
  listeners.add(listener);
  return () => {
    for (const event of events) document.removeEventListener(event, listener);
    listeners.delete(listener);
  };
}

/** The formats at the cursor, or null while no text of a note is being written. */
export function useFormats(): Format[] | null {
  // A string, because the hook compares the results.
  const formats = useSyncExternalStore(subscribe, () => {
    const field = activeField();
    return field && formatsAt(toField(field)).join(" ");
  });
  return formats === null ? null : (formats.split(" ").filter(Boolean) as Format[]);
}
