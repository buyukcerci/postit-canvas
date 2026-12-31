import { standardKeymap } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import { Direction, EditorView, keymap, placeholder } from "@codemirror/view";
import { useSyncExternalStore } from "react";
import { formatsAt, type Format } from "../board/markupEdits";
import { searchKey } from "../board/text";
import type { Point } from "../board/types";
import formattedText from "../formattedText.css?inline";
import { looks } from "./look";
import styles from "./textField.css?inline";
import {
  endComposition,
  markedText,
  pressArrow,
  pressBackspace,
  pressDelete,
  pressEnter,
  pressFormat,
  pressRedo,
  pressUndo,
  selectAll,
  showSigns,
  textOf,
  typeText,
  writing,
} from "./writing";

/**
 * The text field of an open note. CodeMirror makes it in a shadow tree, because there it can
 * give the page its styles without a style element, which the rules for the page forbid.
 */

const fields = new WeakMap<Element, EditorView>();

/** The text field of the note that is being written, as long as it has the keyboard. */
function activeField(): EditorView | undefined {
  return document.activeElement ? fields.get(document.activeElement) : undefined;
}

export function format(name: Format): void {
  const view = activeField();
  if (view && !view.compositionStarted) pressFormat(view, name);
}

function pressKey(view: EditorView, event: KeyboardEvent): boolean {
  if (event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey)) return false;
  // On a Turkish keyboard the key with the I gives "ı".
  const name = ({ b: "bold", i: "italic" } as const)[searchKey(event.key)];
  if (name) pressFormat(view, name);
  return name !== undefined;
}

/** An arrow key goes to its side, also in a text that is written from right to left. */
const arrow = (side: 1 | -1, unit: "character" | "word", isExtending = false) => (view: EditorView) => {
  const isLeftToRight = view.textDirectionAt(view.state.selection.main.head) === Direction.LTR;
  return pressArrow(isLeftToRight ? side : side === 1 ? -1 : 1, unit, isExtending)(view);
};

/** From a selection, CodeMirror would only go to its end. */
const fromSelection = (isDown: boolean) => (view: EditorView) => {
  const { main } = view.state.selection;
  if (main.empty) return false;
  const start = EditorSelection.cursor(isDown ? main.to : main.from);
  view.dispatch({ selection: view.moveVertically(start, isDown), scrollIntoView: true, userEvent: "select" });
  return true;
};

const listeners = new Set<() => void>();
const tellListeners = () => listeners.forEach((listener) => listener());

/** What is typed goes in the text first and is drawn from there. Input methods write on the page themselves. */
function onBeforeInput(event: InputEvent, view: EditorView): boolean {
  if (event.inputType === "historyUndo") return pressUndo(view);
  if (event.inputType === "historyRedo") return pressRedo(view);
  if (event.inputType !== "insertText" || !event.data || event.isComposing || view.compositionStarted) return false;
  typeText(view, event.data);
  return true;
}

const hasFiles = (data: DataTransfer | null) => data !== null && data.files.length > 0;

const extensions = [
  EditorState.tabSize.of(8),
  EditorView.lineWrapping,
  EditorView.contentAttributes.of({ "aria-label": "Text", spellcheck: "true" }),
  placeholder("Write something…"),
  EditorView.domEventHandlers({
    beforeinput: onBeforeInput,
    // Files are only for the canvas, see useFiles.ts.
    drop: (event) => hasFiles(event.dataTransfer),
    paste: (event) => !event.clipboardData?.getData("text/plain"),
    dblclick(event, view) {
      const place = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (place !== null && !(event.target instanceof HTMLInputElement)) showSigns(view, place);
      return false;
    },
    click(event, view) {
      const { from, to } = view.state.selection.main;
      // The line break is selected too, and whoever types then would pull up the next line, without its bullet.
      const isLine = event.detail >= 3 && from < to && view.state.doc.lineAt(to).from === to;
      if (isLine) view.dispatch({ selection: { anchor: from, head: to - 1 }, userEvent: "select.pointer" });
      return false;
    },
  }),
  // CodeMirror reads what the input method has written a moment after this event.
  EditorView.domEventObservers({ compositionend: (_, view) => void setTimeout(() => endComposition(view)) }),
  EditorView.clipboardOutputFilter.of((_, state) => markedText(state)),
  keymap.of([
    { any: pressKey },
    { key: "Enter", run: pressEnter, shift: pressEnter },
    { key: "Backspace", run: pressBackspace(), shift: pressBackspace() },
    { key: "Delete", run: pressDelete() },
    { key: "Mod-Backspace", run: pressBackspace("word") },
    { key: "Mod-Delete", run: pressDelete("word") },
    { key: "ArrowLeft", run: arrow(-1, "character"), shift: arrow(-1, "character", true) },
    { key: "ArrowRight", run: arrow(1, "character"), shift: arrow(1, "character", true) },
    { key: "Mod-ArrowLeft", run: arrow(-1, "word"), shift: arrow(-1, "word", true) },
    { key: "Mod-ArrowRight", run: arrow(1, "word"), shift: arrow(1, "word", true) },
    { key: "ArrowUp", run: fromSelection(false) },
    { key: "ArrowDown", run: fromSelection(true) },
    { key: "Mod-a", run: selectAll },
    { key: "Mod-z", run: pressUndo, shift: pressRedo },
    { key: "Mod-y", run: pressRedo },
    ...standardKeymap,
  ]),
  writing,
  looks,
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
  /** Puts the cursor to a place in the window. */
  putCursorAt(point: Point): void;
  /** The element that scrolls the text. */
  scroller: HTMLElement;
  close(): void;
}

const sheet = "adoptedStyleSheets" in document ? new CSSStyleSheet() : null;
sheet?.replaceSync(formattedText + styles);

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
          const text = textOf(state);
          if (text === given) return;
          given = text;
          onChange(text);
        }),
      ],
    });
  const view = new EditorView({ state: stateOf(body), parent: root, root });
  // The browser gives it the keyboard after a click on the scroll bar, and when the field itself gets it.
  view.scrollDOM.addEventListener("focus", () => view.focus());
  fields.set(host, view);
  return {
    show(body) {
      if (body === given) return;
      given = body;
      const { anchor } = view.state.selection.main;
      view.setState(stateOf(body));
      view.dispatch({ selection: { anchor: Math.min(anchor, view.state.doc.length) }, userEvent: "select" });
    },
    scroller: view.scrollDOM,
    focus: () => view.focus(),
    putCursorAt: (point) =>
      view.dispatch({ selection: { anchor: view.posAtCoords(point, false) }, userEvent: "select.pointer" }),
    putCursor: (place) =>
      view.dispatch({
        selection: EditorSelection.cursor(Math.min(place, view.state.doc.length)),
        scrollIntoView: true,
        userEvent: "select",
      }),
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
    if (!view) return null;
    // Only the lines with the selection count, and a text can be very long.
    const { doc, selection } = view.state;
    const { from, to } = selection.main;
    const at = doc.lineAt(from).from;
    const text = doc.sliceString(at, doc.lineAt(to).to);
    return formatsAt({ text, start: from - at, end: to - at }).join(" ");
  });
  return formats === null ? null : (formats.split(" ").filter(Boolean) as Format[]);
}
