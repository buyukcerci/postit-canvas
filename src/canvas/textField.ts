import { history, invertedEffects, isolateHistory, redo, standardKeymap, undo } from "@codemirror/commands";
import { EditorSelection, EditorState, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { useSyncExternalStore } from "react";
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
import styles from "./textField.css?inline";

/**
 * The text field of an open note. CodeMirror makes it in a shadow tree, because there it can
 * give the page its styles without a style element, which the rules for the page forbid.
 */

const fields = new WeakMap<Element, EditorView>();

/** The text field of the note that is being written, as long as it has the keyboard. */
function activeField(): EditorView | undefined {
  return document.activeElement ? fields.get(document.activeElement) : undefined;
}

const toField = ({ doc, selection: { main } }: EditorState): Field => ({
  text: doc.toString(),
  start: main.from,
  end: main.to,
});

const setPairs = StateEffect.define<SignPair[]>();

/** The signs of formats that are not in the note while they are empty. */
const signPairs = StateField.define<SignPair[]>({
  create: () => [],
  update(pairs, tr) {
    // One step of Ctrl+Z can have several of them, and the oldest one comes last.
    const set = tr.effects.findLast((effect) => effect.is(setPairs));
    if (set) return set.value as SignPair[];
    if (!tr.docChanged) return pairs;
    // Formats in the line are remembered now, because this may delete the text in them.
    const { from, to } = changedIn(tr);
    const all = [...pairs, ...pairsIn({ text: tr.startState.doc.toString(), start: from, end: to })];
    const unique = new Map(all.map((pair) => [JSON.stringify(pair), pair]));
    return movePairs([...unique.values()], changedIn(tr));
  },
});

/** What a change has replaced, as one stretch. */
function changedIn({ changes }: Transaction): Stretch & { length: number } {
  let [from, to, end] = [Infinity, 0, 0];
  changes.iterChangedRanges((fromA, toA, _, toB) => {
    from = Math.min(from, fromA);
    to = toA;
    end = toB;
  });
  return { from, to, length: end - from };
}

function change(view: EditorView, after: Field, pairs: SignPair[], scroll = true): void {
  const { from, to, insert, start, end } = toText(view.state.doc.toString(), after);
  view.dispatch({
    changes: from === to && !insert ? undefined : { from, to, insert },
    selection: { anchor: start, head: end },
    effects: setPairs.of(pairs),
    annotations: isolateHistory.of("full"),
    scrollIntoView: scroll,
  });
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
function tidy(state: EditorState, keep: boolean): { now: Field; pairs: SignPair[] } {
  let now = toField(state);
  let pairs = state.field(signPairs);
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

export function format(name: Format): void {
  const view = activeField();
  if (view && !view.compositionStarted) pressFormat(view, name);
}

/** What a format key does. Beside empty signs it would only add more of them. */
function pressFormat(view: EditorView, name: Format): void {
  const { now, pairs } = tidy(view.state, true);
  const edit = toggleFormat(now, name);
  if (!edit) return;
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
  change(view, after, moved, false);
}

/** What the last Enters did in a text, for a Backspace right after them. */
const enteredIn = new WeakMap<EditorView, (Entered & { pairs: SignPair[] })[]>();
/** So many characters of earlier texts are remembered. */
const MAX_REMEMBERED = 1_000_000;

/** How many of the texts, the latest first, are to be remembered. The last one always is. */
function countLatest(texts: string[]): number {
  let size = 0;
  const first = texts.findLastIndex((text) => (size += text.length) > MAX_REMEMBERED);
  return Math.max(1, texts.length - 1 - first);
}

function pressEnter(view: EditorView): boolean {
  const before = toField(view.state);
  const old = view.state.field(signPairs);
  // Between signs that no letter could be formatted with, Enter would leave one in each line.
  const { now, pairs } = tidy(view.state, emptySignsAt(before) !== null);
  const { start, end } = now;
  const edit = enterKey(now) ?? { from: start, to: end, insert: "\n", start: start + 1, end: start + 1 };
  const after = apply(now, edit);
  // Of two lines that are the same, the cursor is in the new one.
  const moved = movePairs(pairs, findReplacement(now.text, after.text, after.start));
  const put = emptySignsAt(after);
  change(view, after, put ? [...moved, put] : moved);
  const entered = [...(enteredIn.get(view) ?? []), { before, after, pairs: old }];
  enteredIn.set(view, entered.slice(-countLatest(entered.map((one) => one.before.text + one.after.text))));
  return true;
}

function pressBackspace(view: EditorView): boolean {
  const back = takeEnterBack(toField(view.state), enteredIn.get(view) ?? []);
  if (!back) return deleteEmpty(view);
  change(view, back.taken.before, back.taken.pairs);
  enteredIn.set(view, back.entered);
  return true;
}

/** With one of two signs deleted, the other one would be shown. So all around the cursor go at once. */
function deleteEmpty(view: EditorView): boolean {
  const pairs = view.state.field(signPairs);
  const empty = emptyAtCursor(toField(view.state), pairs);
  if (!empty) return false;
  view.dispatch({ changes: empty, annotations: isolateHistory.of("full"), scrollIntoView: true });
  return true;
}

function pressKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return false;
  // On a Turkish keyboard the key with the I gives "ı".
  const name = ({ b: "bold", i: "italic" } as const)[searchKey(event.key)];
  if (name) pressFormat(view, name);
  return name !== undefined;
}

const listeners = new Set<() => void>();
const tellListeners = () => listeners.forEach((listener) => listener());

/** What is typed goes in the text first and is drawn from there. Input methods write on the page themselves. */
function typeText(event: InputEvent, view: EditorView): boolean {
  if (event.inputType !== "insertText" || !event.data || event.isComposing || view.compositionStarted) return false;
  view.dispatch(view.state.replaceSelection(event.data), { userEvent: "input.type", scrollIntoView: true });
  return true;
}

const hasFiles = (data: DataTransfer | null) => data !== null && data.files.length > 0;

const extensions = [
  history(),
  EditorState.tabSize.of(8),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ "aria-label": "Text", spellcheck: "true" }),
  placeholder("Write something…"),
  signPairs,
  invertedEffects.of((tr) => (tr.docChanged ? [setPairs.of(tr.startState.field(signPairs))] : [])),
  EditorView.domEventHandlers({
    beforeinput: typeText,
    // Files are only for the canvas, see useFiles.ts.
    drop: (event) => hasFiles(event.dataTransfer),
    paste: (event) => !event.clipboardData?.getData("text/plain"),
  }),
  keymap.of([
    { any: pressKey },
    { key: "Enter", run: pressEnter },
    { key: "Backspace", run: pressBackspace },
    { key: "Delete", run: deleteEmpty },
    { key: "Mod-z", run: undo, shift: redo, preventDefault: true },
    { key: "Mod-y", run: redo, preventDefault: true },
    ...standardKeymap,
  ]),
  EditorView.updateListener.of(tellListeners),
];

/** What CodeMirror must not hear of, because it would do more than a normal text field. */
function listenFirst(host: HTMLElement): void {
  // While an input method is at work, all keys belong to it.
  host.addEventListener("keydown", (event) => event.isComposing && event.stopImmediatePropagation(), true);
  // With nothing selected it would copy or cut the line.
  const isEmpty = () => fields.get(host)?.state.selection.main.empty;
  for (const type of ["copy", "cut"]) {
    host.addEventListener(type, (event) => isEmpty() && event.stopImmediatePropagation(), true);
  }
}

export interface TextField {
  /** Shows the text when it is not the one that the field has given last. */
  show(body: string): void;
  focus(): void;
  putCursor(place: number): void;
  close(): void;
}

const sheet = "adoptedStyleSheets" in document ? new CSSStyleSheet() : null;
sheet?.replaceSync(styles);

export function openField(host: HTMLElement, body: string, onChange: (body: string) => void): TextField {
  if (!host.shadowRoot) {
    const { adoptedStyleSheets } = host.attachShadow({ mode: "open", delegatesFocus: true });
    if (sheet) adoptedStyleSheets.push(sheet);
    listenFirst(host);
  }
  const root = host.shadowRoot!;
  let given = body;
  const stateOf = (doc: string) =>
    EditorState.create({
      doc,
      extensions: [
        extensions,
        EditorView.updateListener.of(({ docChanged, state }) => {
          if (!docChanged) return;
          given = withoutEmpty(state.doc.toString(), state.field(signPairs));
          onChange(given);
        }),
      ],
    });
  const view = new EditorView({ state: stateOf(body), parent: root, root });
  fields.set(host, view);
  return {
    show(body) {
      if (body === given) return;
      given = body;
      const { anchor } = view.state.selection.main;
      view.setState(stateOf(body));
      view.dispatch({ selection: { anchor: Math.min(anchor, view.state.doc.length) } });
    },
    focus: () => view.focus(),
    putCursor: (place) =>
      view.dispatch({ selection: EditorSelection.cursor(Math.min(place, view.state.doc.length)) }),
    close() {
      view.destroy();
      fields.delete(host);
      // The browser does not tell when the field with the keyboard leaves the page.
      tellListeners();
    },
  };
}

function subscribe(listener: () => void): () => void {
  const events = ["focusin", "focusout"];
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
    const view = activeField();
    return view ? formatsAt(toField(view.state)).join(" ") : null;
  });
  return formats === null ? null : (formats.split(" ").filter(Boolean) as Format[]);
}
