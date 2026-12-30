import { useSyncExternalStore, type KeyboardEvent } from "react";
import {
  findEmpty,
  findReplacement,
  movePairs,
  withoutEmpty,
  type SignPair,
  type Stretch,
} from "../board/emptySigns";
import {
  emptySignsAt,
  enterKey,
  formatsAt,
  pairsIn,
  takeEnterBack,
  toggleFormat,
  toText,
  type Edit,
  type Entered,
  type Field,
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

/** A text field with the signs of formats in it, which are not in the note while they are empty. */
interface Writing {
  text: string;
  pairs: SignPair[];
  /** The pairs in earlier texts, also in those without any, for Ctrl+Z and Ctrl+Y. */
  known: Map<string, SignPair[]>;
}

const writings = new WeakMap<HTMLTextAreaElement, Writing>();
/** So many characters of earlier texts are remembered. */
const MAX_REMEMBERED = 1_000_000;

/** How many of the texts, the latest first, are to be remembered. The last one always is. */
function countLatest(texts: string[]): number {
  let size = 0;
  const first = texts.findLastIndex((text) => (size += text.length) > MAX_REMEMBERED);
  return Math.max(1, texts.length - 1 - first);
}

/** What is known of the field while it has this text. */
function writingIn(field: HTMLTextAreaElement, text: string): Writing {
  const writing = writings.get(field);
  return writing?.text === text ? writing : { text, pairs: [], known: writing?.known ?? new Map() };
}

function keepWriting(field: HTMLTextAreaElement, before: Writing, text: string, pairs: SignPair[]): void {
  const { known } = before;
  if (!known.has(before.text)) known.set(before.text, before.pairs);
  // The same text can have other pairs than the last time. It is the latest one now.
  known.delete(text);
  known.set(text, pairs);
  const texts = [...known.keys()];
  for (const old of texts.slice(0, -countLatest(texts))) known.delete(old);
  writings.set(field, { text, pairs, known });
}

/** The text for the note after the field has changed. `before` is what the field had before. */
export function textForNote(field: HTMLTextAreaElement, before: string, isHistory: boolean): string {
  const { value, selectionEnd } = field;
  // What the app itself has changed is known already.
  if (writings.get(field)?.text !== value) {
    const writing = writingIn(field, before);
    const replaced = findReplacement(before, value, selectionEnd);
    // Formats in the line are remembered now, because this may delete the text in them.
    const pairs = [...writing.pairs, ...pairsIn({ text: before, start: replaced.from, end: replaced.to })];
    const unique = new Map(pairs.map((pair) => [JSON.stringify(pair), pair]));
    const known = isHistory ? writing.known.get(value) : undefined;
    keepWriting(field, writing, value, known ?? movePairs([...unique.values()], replaced));
  }
  return withoutEmpty(value, writings.get(field)!.pairs);
}

/** Makes the field what a key of the app makes of it. */
function change(field: HTMLTextAreaElement, after: Field, pairs: SignPair[]): void {
  if (after.text !== field.value) keepWriting(field, writingIn(field, field.value), after.text, pairs);
  type(field, toText(field.value, after));
}

function apply({ text }: Field, { from, to, insert, start, end }: Edit): Field {
  return { text: text.slice(0, from) + insert + text.slice(to), start, end };
}

/** The signs right around the cursor, with this many characters on each side. */
function pairAt(cursor: number, size: number): SignPair {
  return { open: { from: cursor - size, to: cursor }, close: { from: cursor, to: cursor + size } };
}

/** The largest empty pair with the cursor in its middle. */
function emptyAtCursor({ text, start, end }: Field, pairs: SignPair[]): Stretch | undefined {
  return findEmpty(text, pairs).findLast(({ from, to }) => start === end && from + to === 2 * start);
}

/** The field without the empty pairs, but for those at the cursor if they are to be kept. */
function tidy(field: HTMLTextAreaElement, keep: boolean): { now: Field; pairs: SignPair[] } {
  let now: Field = toField(field);
  let { pairs } = writingIn(field, now.text);
  for (;;) {
    const kept = keep && emptyAtCursor(now, pairs);
    const other = findEmpty(now.text, pairs).findLast(({ from, to }) => !kept || to <= kept.from || from >= kept.to);
    if (!other) return { now, pairs };
    const { from, to } = other;
    const move = (place: number) => (place <= from ? place : Math.max(from, place - (to - from)));
    now = { text: now.text.slice(0, from) + now.text.slice(to), start: move(now.start), end: move(now.end) };
    pairs = movePairs(pairs, { from, to, length: 0 });
  }
}

/** What a format key does. Beside empty signs it would only add more of them. */
function pressFormat(field: HTMLTextAreaElement, name: Format): boolean {
  const { now, pairs } = tidy(field, true);
  const edit = toggleFormat(now, name);
  if (!edit) return false;
  const { from, to, insert } = edit;
  const after = apply(now, edit);
  const moved = movePairs(pairs, { from, to, length: insert.length });
  const old = emptyAtCursor(now, pairs);
  if (old) {
    const isInside = from >= old.from && to <= old.to;
    const added = isInside ? after.text.length - now.text.length : 0;
    moved.push(pairAt(after.start, (old.to - old.from + added) / 2));
  } else if (from === to && after.start === after.end && 2 * (after.start - from) === insert.length) {
    moved.push(pairAt(after.start, insert.length / 2));
  }
  change(field, after, moved);
  return true;
}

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
  const { scrollTop } = field;
  if (!pressFormat(field, name)) return;
  field.scrollTop = scrollTop;
}

/** What the last Enters did in a text, for a Backspace right after them. */
const enteredIn = new WeakMap<HTMLTextAreaElement, Entered[]>();

function pressEnter(field: HTMLTextAreaElement): boolean {
  const before = toField(field);
  // Between signs that no letter could be formatted with, Enter would leave one in each line.
  const { now, pairs } = tidy(field, emptySignsAt(before) !== null);
  const edit = enterKey(now);
  if (!edit && now.text === before.text) return false;
  const { start, end } = now;
  const after = apply(now, edit ?? { from: start, to: end, insert: "\n", start: start + 1, end: start + 1 });
  // Of two lines that are the same, the cursor is in the new one.
  const moved = movePairs(pairs, findReplacement(now.text, after.text, after.start));
  const put = emptySignsAt(after);
  change(field, after, put ? [...moved, put] : moved);
  const entered = [...(enteredIn.get(field) ?? []), { before, after }];
  enteredIn.set(field, entered.slice(-countLatest(entered.map((one) => one.before.text + one.after.text))));
  return true;
}

function pressBackspace(field: HTMLTextAreaElement): boolean {
  const back = takeEnterBack(toField(field), enteredIn.get(field) ?? []);
  if (!back) return deleteEmpty(field);
  deleteWith(field, apply(toField(field), back.edit));
  enteredIn.set(field, back.entered);
  return true;
}

/** With one of two signs deleted, the other one would be shown. So all around the cursor go at once. */
function deleteEmpty(field: HTMLTextAreaElement): boolean {
  const now = toField(field);
  const empty = emptyAtCursor(now, writingIn(field, now.text).pairs);
  if (!empty) return false;
  const { from, to } = empty;
  deleteWith(field, { text: now.text.slice(0, from) + now.text.slice(to), start: from, end: from });
  return true;
}

/** Deleting can lead back to an earlier text, with the pairs that it had. */
function deleteWith(field: HTMLTextAreaElement, after: Field): void {
  const { value } = field;
  const { pairs, known } = writingIn(field, value);
  const moved = movePairs(pairs, findReplacement(value, after.text, after.start));
  change(field, after, known.get(after.text) ?? moved);
}

const textKeys: Record<string, (field: HTMLTextAreaElement) => boolean> = {
  Enter: pressEnter,
  Backspace: pressBackspace,
  Delete: deleteEmpty,
};

/** The keys that do something else in the text of a note than in other fields. */
export function onTextKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
  if (event.nativeEvent.isComposing || event.altKey || event.shiftKey) return;
  if (event.ctrlKey || event.metaKey) {
    // On a Turkish keyboard the key with the I gives "ı".
    const name = ({ b: "bold", i: "italic" } as const)[searchKey(event.key)];
    if (!name) return;
    event.preventDefault();
    format(name);
  } else if (textKeys[event.key]?.(event.currentTarget)) {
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
