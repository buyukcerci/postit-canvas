import { history, invertedEffects, isolateHistory, redo, undo } from "@codemirror/commands";
import {
  Annotation,
  EditorSelection,
  EditorState,
  findClusterBreak,
  MapMode,
  StateEffect,
  StateField,
  Transaction,
  type ChangeDesc,
  type Extension,
  type SelectionRange,
  type StateCommand,
  type TransactionSpec,
} from "@codemirror/state";
import { asOld, pairsIn, readLine, settle, waitingPairs, type LineLook, type OldPair } from "../board/hiddenSigns";
import { charBefore, MAX_FORMATTED, type Mark, type Pair } from "../board/markup";
import {
  enterKey,
  markChanges,
  takeEnterBack,
  toggleFormat,
  toText,
  type Entered,
  type Field,
  type Format,
  type Stretch,
} from "../board/markupEdits";

/**
 * What the text field of an open note does with the hidden signs of its formats. The text in it
 * has all of them, so that it is the text of the note. Nothing here needs the page.
 */

const setHeld = StateEffect.define<Pair[]>();
/** The signs around text that is still being written, see readLine in board/hiddenSigns.ts. */
const held = StateField.define<Pair[]>({
  create: () => [],
  update(pairs, tr) {
    // One step of Ctrl+Z can have several of them, and the oldest one comes last.
    const set = tr.effects.findLast((effect) => effect.is(setHeld));
    if (set) return set.value as Pair[];
    return tr.docChanged ? pairs.flatMap((pair) => movePair(pair, tr.changes) ?? []) : pairs;
  },
});

function movePair({ mark, from, start, end, to }: Pair, changes: ChangeDesc): Pair | null {
  const [open, close] = [moveSign({ from, to: start }, changes), moveSign({ from: end, to }, changes)];
  return open && close && { mark, from: open.from, start: open.to, end: close.from, to: close.to };
}

/** Where a sign is after a change, or null when a part of it is gone. */
function moveSign({ from, to }: Stretch, changes: ChangeDesc): Stretch | null {
  for (let at = from; at < to; at++) {
    if (changes.mapPos(at, 1, MapMode.TrackAfter) === null) return null;
  }
  const moved = { from: changes.mapPos(from, 1), to: changes.mapPos(to, -1) };
  return moved.to - moved.from === to - from ? moved : null;
}

/** Formatted text that shows its signs as they were typed, or the signs at the start of a line. */
interface Piece extends Stretch {
  isLine: boolean;
}

const mapPiece = ({ from, to, isLine }: Piece, changes: ChangeDesc): Piece => ({
  from: changes.mapPos(from, -1),
  to: changes.mapPos(to, 1),
  isLine,
});
const reveal = StateEffect.define<Piece>({ map: mapPiece });
/** Typed signs that have turned into a format. It is a step of its own, for Ctrl+Z. */
const conceal = StateEffect.define<Piece>({ map: mapPiece });
/** It lasts as long as the cursor or the selection is in it. */
const revealed = StateField.define<Piece | null>({
  create: () => null,
  update(piece, tr) {
    for (const effect of tr.effects) {
      if (effect.is(reveal)) piece = effect.value;
      if (effect.is(conceal)) piece = null;
    }
    if (!piece || (!tr.docChanged && !tr.selection)) return piece;
    if (!tr.effects.some((effect) => effect.is(reveal))) {
      piece = mapPiece(piece, tr.changes);
    }
    const { from, to } = tr.newSelection.main;
    return from >= piece.from && to <= piece.to ? piece : null;
  },
});

/** Whether the text is so long that it is shown as it was typed. That lasts until the note is opened again. */
const plain = StateField.define<boolean>({
  create: ({ doc }) => doc.length > MAX_FORMATTED,
  update: (isPlain, { newDoc }) => isPlain || newDoc.length > MAX_FORMATTED,
});
export const isPlain = (state: EditorState): boolean => state.field(plain);
/** For a field that has shown its text in this way before. */
export const staysPlain: Extension = plain.init(() => true);

/** Signs that were put right after the cursor has left them. Nothing of it can be seen. */
const tidied = StateEffect.define<null>();
/** For changes that know themselves what becomes of the signs. */
const isRight = Annotation.define<boolean>();
/** An input method has finished a word. */
const settleNow = StateEffect.define<null>();

/** How a line looks, with the pairs that show their signs. */
export interface ShownLine extends LineLook {
  from: number;
  to: number;
  shown: Pair[];
  /** The signs that are not to be seen, in the order of the text. */
  hidden: Stretch[];
}

/** `head` is the cursor, when it is not where the state has it. */
export function lookAt(state: EditorState, place: number, head = state.selection.main.head): ShownLine {
  const { from, to, text } = state.doc.lineAt(place);
  if (isPlain(state)) return { start: null, content: from, pairs: [], from, to, shown: [], hidden: [] };
  const look = readLine(text, from, head >= from && head <= to ? head : null, state.field(held));
  const piece = state.field(revealed);
  const isShownLine = piece?.isLine && piece.from <= to && piece.to >= from;
  const isSigns = (a: number, b: number) => /^[*_~]*$/.test(text.slice(a - from, b - from));
  const shown =
    piece && !piece.isLine
      ? look.pairs.filter(
          (pair) =>
            pair.from >= piece.from && pair.to <= piece.to && isSigns(piece.from, pair.from) && isSigns(pair.to, piece.to),
        )
      : [];
  const hidden: Stretch[] = look.start && !isShownLine ? [{ from, to: look.content }] : [];
  const signs = look.pairs
    .filter((pair) => !shown.includes(pair))
    .flatMap((pair) => [{ from: pair.from, to: pair.start }, { from: pair.end, to: pair.to }]);
  hidden.push(...signs.filter((sign) => sign.from < sign.to).sort((a, b) => a.from - b.from));
  return { ...look, from, to, shown, hidden };
}

/** Whether other signs are hidden, in the same text. */
export const hasNewLook = (before: EditorState, now: EditorState): boolean =>
  isPlain(before) !== isPlain(now) || before.field(held) !== now.field(held) || before.field(revealed) !== now.field(revealed);

/** Whether the signs at the start of the line are shown as they were typed. */
export const showsStart = ({ start, from, content, hidden }: ShownLine): boolean =>
  start !== null && !(hidden[0]?.from === from && hidden[0].to === content);

// Places. Between two characters with hidden signs there are several that look the same.

/** Goes over the hidden signs that are right beside a place. */
function skip({ hidden }: ShownLine, place: number, dir: 1 | -1): number {
  for (const sign of dir > 0 ? hidden : hidden.toReversed()) {
    if (dir > 0 && sign.from <= place && place < sign.to) place = sign.to;
    if (dir < 0 && sign.from < place && place <= sign.to) place = sign.from;
  }
  return place;
}

/**
 * The one of these places where writing goes on as in other programs: with the formats of the
 * character before the cursor, or at the start of a line with those of the one behind it.
 */
function placeAt(state: EditorState, place: number, head = place): number {
  const line = lookAt(state, place, head);
  const start = line.start && !showsStart(line) ? line.content : line.from;
  if (place < start) place = start;
  const before = Math.max(start, skip(line, place, -1));
  if (before > start) return before;
  // Only over the first signs of formats: "|**" belongs to an empty one.
  let at = start;
  for (const { from, start: text } of line.pairs) if (from === at && !line.shown.some((pair) => pair.from === from)) at = text;
  return at;
}

/** A selection without the hidden signs at its ends, so that what replaces it has its format. */
function shrink(state: EditorState, { from, to }: Stretch, head: number): Stretch {
  const start = skip(lookAt(state, from, head), from, 1);
  const end = skip(lookAt(state, to, head), to, -1);
  const place = placeAt(state, from, head);
  return start < end ? { from: start, to: end } : { from: place, to: place };
}

function usualSelection(state: EditorState, range: SelectionRange): SelectionRange {
  const { from, to, anchor, head } = range;
  if (range.empty) {
    const place = placeAt(state, head);
    return place === head ? range : EditorSelection.cursor(place, range.assoc, undefined, range.goalColumn);
  }
  const all = shrink(state, { from, to }, head);
  if (all.from === from && all.to === to) return range;
  return anchor < head
    ? EditorSelection.range(all.from, all.to, range.goalColumn)
    : EditorSelection.range(all.to, all.from, range.goalColumn);
}

/** The place one character or word away. A line break counts as a character. */
export function step(state: EditorState, from: number, dir: 1 | -1, unit: "character" | "word"): number {
  const line = lookAt(state, from);
  const place = skip(line, from, dir);
  if (place === (dir > 0 ? line.to : line.from)) return Math.min(state.doc.length, Math.max(0, place + dir));
  const { text, placeOf, indexOf } = visible(state, line);
  const at = indexOf(place);
  const next = unit === "word" ? wordEnd(text, at, dir) : findClusterBreak(text, at, dir > 0);
  if (dir < 0) return placeOf(next);
  // Right behind the last character that was passed, and before the signs there.
  return next === 0 ? line.from : placeOf(next - 1) + 1;
}

interface Visible {
  text: string;
  /** Where a character of it is in the note, and the other way round. The end counts as one. */
  placeOf: (index: number) => number;
  indexOf: (place: number) => number;
}

/** The text of a line that can be seen. */
function visible(state: EditorState, line: ShownLine): Visible {
  if (line.hidden.length === 0) {
    const text = state.sliceDoc(line.from, line.to);
    return { text, placeOf: (index) => line.from + index, indexOf: (place) => place - line.from };
  }
  let text = "";
  const places: number[] = [];
  let read = line.from;
  for (const { from, to } of [...line.hidden, { from: line.to, to: line.to }]) {
    if (from > read) text += state.sliceDoc(read, from);
    for (; read < from; read++) places.push(read);
    read = Math.max(read, to);
  }
  places.push(line.to);
  return { text, placeOf: (index) => places[index]!, indexOf: (place) => places.findIndex((one) => one >= place) };
}

/** Longer words are taken in pieces. */
const MAX_WORD = 1000;

/** Where the piece of a word before or behind a place ends, never in the middle of a character. */
function farthest(text: string, at: number, dir: 1 | -1): number {
  const end = at + dir * MAX_WORD;
  if (end <= 0 || end >= text.length) return dir > 0 ? text.length : 0;
  const between = findClusterBreak(text, end, dir < 0);
  return (between - at) * dir > 0 ? between : findClusterBreak(text, at, dir > 0);
}

/** As in other text fields of Windows: forward to the start of the next word, back to the start of this one. */
function wordEnd(text: string, at: number, dir: 1 | -1): number {
  if (dir > 0) {
    const rest = /^(?:[\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_\s]+|)\s*/u.exec(text.slice(at))![0];
    return at + rest.length;
  }
  const [rest] = /(?:[\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_\s]+|)\s*$/u.exec(text.slice(farthest(text, at, -1), at))!;
  return at - rest.length;
}

/** The word at a place, also when a part of it has another format. Null between words. */
export function wordAt(state: EditorState, place: number): Stretch | null {
  const { text, placeOf, indexOf } = visible(state, lookAt(state, place));
  const at = indexOf(place);
  const before = /[\p{L}\p{M}\p{N}_]*$/u.exec(text.slice(farthest(text, at, -1), at))![0].length;
  const after = /^[\p{L}\p{M}\p{N}_]*/u.exec(text.slice(at, farthest(text, at, 1)))![0].length;
  return before + after === 0 ? null : { from: placeOf(at - before), to: placeOf(at + after - 1) + 1 };
}

// Changes

const shiftSign = <T extends Stretch | null>(sign: T, by: number): T =>
  sign && { ...sign, from: sign.from + by, to: sign.to + by };

const shiftPair = ({ mark, from, start, end, to }: Pair, by: number): Pair => ({
  mark,
  from: from + by,
  start: start + by,
  end: end + by,
  to: to + by,
});

const shiftOld = (pair: OldPair, by: number): OldPair => ({
  ...pair,
  open: shiftSign(pair.open, by),
  close: shiftSign(pair.close, by),
  openAt: pair.openAt + by,
  closeAt: pair.closeAt + by,
});

/** Pairs that were hidden before a transaction, and where they are after it. */
function pairsAfter(tr: Transaction): { old: OldPair[]; starts: Stretch[]; from: number; to: number } {
  const { startState, changes } = tr;
  const lines = new Map<number, ShownLine>();
  let [from, to] = [Infinity, 0];
  const take = (place: number) => {
    const line = lookAt(startState, place);
    lines.set(line.from, line);
  };
  const include = (sign: Stretch | null) => {
    if (!sign) return;
    from = Math.min(from, sign.from);
    to = Math.max(to, sign.to);
  };
  changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    // Only the first and the last line can keep one sign of two.
    take(fromA);
    take(toA);
    include({ from: fromB, to: toB });
  });
  for (const pair of startState.field(held)) take(pair.from);

  const starts: Stretch[] = [];
  const old: OldPair[] = [];
  changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
    if (inserted.length < 3) return;
    const text = inserted.toString();
    old.push(...pairsIn(text).map((pair) => shiftOld(asOld(text, pair), fromB)));
  });
  for (const line of [...lines.values()].sort((a, b) => a.from - b.from)) {
    if (line.start && !showsStart(line)) {
      // With the spaces before it, unless some of them are gone.
      const signs = [line.from, line.from + line.start.indent.length].map((from) => moveSign({ from, to: line.content }, changes));
      const start = signs[0] ?? signs[1] ?? null;
      if (start) starts.push(start);
      include(start);
    }
    const text = startState.sliceDoc(line.from, line.to);
    for (const pair of line.pairs) {
      const open = moveSign({ from: pair.from, to: pair.start }, changes);
      const close = moveSign({ from: pair.end, to: pair.to }, changes);
      // What somebody does to signs that can be seen is left as it is.
      if ((!open && !close) || (line.shown.includes(pair) && !(open && close))) continue;
      include(open);
      include(close);
      const { mark, signs } = asOld(text, shiftPair(pair, -line.from));
      const [openAt, closeAt] = [changes.mapPos(pair.start, 1), changes.mapPos(pair.end, 1)];
      old.push({ mark, signs, open, close, openAt, closeAt });
    }
  }
  return { old, starts, from, to };
}

/** What has to be done after a transaction so that no hidden sign comes into view. */
function repair(tr: Transaction): { spec: TransactionSpec; isChanged: boolean } | null {
  const { newDoc, newSelection } = tr;
  const { old, starts, ...touched } = pairsAfter(tr);
  if (old.length + starts.length === 0) return null;
  const at = newDoc.lineAt(touched.from).from;
  const end = newDoc.lineAt(touched.to).to;
  const text = newDoc.sliceString(at, end);
  const { empty, anchor, head } = newSelection.main;
  const isIn = (place: number) => place >= at && place <= end;
  const settled = settle(
    text,
    empty && isIn(head) ? head - at : null,
    old.map((pair) => shiftOld(pair, -at)),
    starts.map((start) => shiftSign(start, -at)),
    [anchor, head].map((place) => Math.min(Math.max(place - at, 0), text.length)),
  );
  const effects = setHeld.of(settled.held.map((pair) => shiftPair(pair, at)));
  if (settled.text === text) return { spec: { effects }, isChanged: false };
  const { from, to, insert } = toText(text, { text: settled.text, start: 0, end: 0 });
  const place = (index: 0 | 1) => {
    const old = [anchor, head][index]!;
    if (isIn(old)) return at + settled.places[index]!;
    return old < at ? old : old + settled.text.length - text.length;
  };
  return {
    spec: {
      effects,
      changes: { from: at + from, to: at + to, insert },
      selection: { anchor: empty ? place(1) : place(0), head: place(1) },
    },
    isChanged: true,
  };
}

/** After a change the cursor stays where it is, but never in a hidden sign or before the first ones of a line. */
function rightSelection(state: EditorState): SelectionRange {
  const { main } = state.selection;
  const usual = usualSelection(state, main);
  const isInSign = ({ from, to }: Stretch) => from < main.head && main.head < to;
  const isFine = main.empty && usual.head < main.head && !lookAt(state, main.head).hidden.some(isInSign);
  return isFine ? main : usual;
}

/** Signs that are hidden only now can be around the cursor. */
function withRightCursor(tr: Transaction, spec: TransactionSpec): TransactionSpec[] {
  // Ctrl+A takes the hidden signs too.
  if (!tr.isUserEvent("select")) return [tr, spec];
  const { state } = tr.startState.update(tr, { ...spec, filter: false });
  const { main } = state.selection;
  const selection = usualSelection(state, main);
  return selection.eq(main) ? [tr, spec] : [tr, spec, { selection, sequential: true }];
}

const keepSignsRight = EditorState.transactionFilter.of((tr) => {
  if (tr.annotation(isRight) || isPlain(tr.startState)) return tr;
  if (tr.isUserEvent("input.type.compose")) {
    // Other changes would disturb the input method. The signs wait until the word is finished.
    const pairs = new Map<number, Pair>();
    tr.changes.iterChangedRanges((from, to) => {
      for (const place of [from, to]) {
        for (const pair of lookAt(tr.startState, place).pairs) {
          const moved = movePair(pair, tr.changes);
          if (moved) pairs.set(pair.from, moved);
        }
      }
    });
    return [tr, { effects: setHeld.of([...pairs.values()]) }];
  }
  if (tr.docChanged) {
    const spec = { ...(repair(tr)?.spec ?? { effects: setHeld.of([]) }), sequential: true };
    const { state } = tr.startState.update(tr, { ...spec, filter: false });
    const selection = rightSelection(state);
    return selection.eq(state.selection.main) ? [tr, spec] : [tr, spec, { selection, sequential: true }];
  }
  const isSettling = tr.effects.some((effect) => effect.is(settleNow));
  if (!tr.selection && !isSettling) return tr;

  if (tr.isUserEvent("select")) {
    const { startState, scrollIntoView, newSelection, effects } = tr;
    const selection = usualSelection(startState, newSelection.main);
    const userEvent = tr.annotation(Transaction.userEvent);
    if (!selection.eq(newSelection.main)) {
      tr = startState.update({ selection, effects, scrollIntoView, userEvent, filter: false });
    }
  }
  const right = tr.startState.field(held).length > 0 ? repair(tr) : null;
  if (!right) return tr;
  const effects = [right.spec.effects as StateEffect<unknown>];
  if (right.isChanged && !isSettling) effects.push(tidied.of(null));
  return withRightCursor(tr, { ...right.spec, effects, sequential: true });
});

/** To be called when an input method has finished a word. */
export function endComposition({ state, dispatch }: Target): void {
  if (state.field(held).length > 0) dispatch(state.update({ effects: settleNow.of(null) }));
}

/** The text for the note: as it would be if the cursor was somewhere else. */
export function textOf(state: EditorState): string {
  return state.field(held).length === 0 ? state.doc.toString() : tidyText(state).text;
}

/** The selected text with the signs of its formats, also when only a part of a formatted text is selected. */
export function markedText(state: EditorState): string {
  const { from, to } = state.selection.main;
  if (isPlain(state)) return state.sliceDoc(from, to);
  const texts: string[] = [];
  for (let at = from; at <= to; ) {
    const line = lookAt(state, at);
    const start = Math.max(at, Math.min(line.content, to));
    const end = Math.min(to, line.to);
    // The signs at the start belong to the whole line.
    const isWhole = to >= line.to && skip(line, at, -1) <= line.content;
    const signs = isWhole ? state.sliceDoc(line.from, line.content) : at < start ? state.sliceDoc(at, start) : "";
    const around = line.pairs.filter((pair) => pair.start < end && pair.end > start);
    const openings = around.filter((pair) => pair.from < start);
    const closings = around.filter((pair) => pair.to > end).toReversed();
    const cut = openings.length + closings.length > 0;
    const text =
      openings.map((pair) => state.sliceDoc(pair.from, pair.start)).join("") +
      state.sliceDoc(start, end) +
      closings.map((pair) => state.sliceDoc(pair.end, pair.to)).join("");
    texts.push(signs + (cut ? withSignsAtWords(text, openings, closings, end - start) : text));
    at = line.to + 1;
  }
  return texts.join("\n");
}

/** In a part of a formatted text there can be a space beside a sign, and then it is none. */
function withSignsAtWords(text: string, openings: Pair[], closings: Pair[], length: number): string {
  const first = openings.reduce((size, pair) => size + pair.start - pair.from, 0);
  let [open, close] = [0, first + length];
  const ends = new Map<Pair, Stretch>();
  for (const pair of closings) ends.set(pair, { from: close, to: (close += pair.to - pair.end) });
  const old = openings.flatMap((pair): OldPair[] => {
    const from = open;
    open += pair.start - pair.from;
    const end = ends.get(pair);
    if (!end) return [];
    return [asOld(text, { mark: pair.mark, from, start: open, end: end.from, to: end.to })];
  });
  return settle(text, null, old).text;
}

// Keys. In a very long text most of them do what CodeMirror does.

/** Without the signs of one format, those of another one around a part of a word can be none any more. */
function withOtherMarks(state: EditorState, now: Field, mark: Mark, after: Field): Field {
  const found = markChanges(now, mark);
  if (!Array.isArray(found)) return after;
  const changes = state.changes(found.map(({ at, remove, insert }) => ({ from: at, to: at + remove, insert })));
  let { text, start, end } = after;
  // From the last line to the first one, so that the places before it stay.
  const numbers = new Set(found.map(({ at }) => state.doc.lineAt(at).number));
  for (const number of [...numbers].sort((a, b) => b - a)) {
    const line = state.doc.line(number);
    const at = changes.mapPos(line.from, -1);
    const stop = text.indexOf("\n", at);
    const to = stop === -1 ? text.length : stop;
    const kept = lookAt(state, line.from).pairs.flatMap((pair): OldPair[] => {
      const { from, start, end, to } = pair;
      const [open, close] = [moveSign({ from, to: start }, changes), moveSign({ from: end, to }, changes)];
      if (!open || !close) return [];
      const { signs } = asOld(line.text, shiftPair(pair, -line.from));
      return [shiftOld({ mark: pair.mark, signs, open, close, openAt: open.to, closeAt: close.from }, -at)];
    });
    const isIn = (place: number) => place >= at && place <= to;
    const cursor = start === end && isIn(start) ? start - at : null;
    const before = text.slice(at, to);
    const settled = settle(before, cursor, kept, [], [start, end].map((place) => Math.min(Math.max(place - at, 0), before.length)));
    if (settled.text === before) continue;
    const by = settled.text.length - before.length;
    const move = (place: number, index: 0 | 1) => (isIn(place) ? at + settled.places[index]! : place < at ? place : place + by);
    text = text.slice(0, at) + settled.text + text.slice(to);
    [start, end] = [move(start, 0), move(end, 1)];
  }
  return { text, start, end };
}

/** The state of a field, and what changes it. */
export interface Target {
  readonly state: EditorState;
  dispatch: (tr: Transaction) => void;
}

const toField = ({ doc, selection: { main } }: EditorState): Field => ({
  text: doc.toString(),
  start: main.from,
  end: main.to,
});

/** Puts a text in the field that is right as it is, also with signs around the cursor that wait for a letter. */
function change(state: EditorState, after: Field, scrollIntoView: boolean, more: StateEffect<unknown>[] = []) {
  const { from, to, insert } = toText(state.doc.toString(), after);
  const spec = {
    changes: from === to && !insert ? undefined : { from, to, insert },
    selection: EditorSelection.range(after.start, after.end),
    effects: [setHeld.of(waiting(after)), ...more],
    annotations: [isRight.of(true), isolateHistory.of("full")],
    scrollIntoView,
  };
  const tr = state.update(spec);
  const selection = rightSelection(tr.state);
  return selection.eq(tr.newSelection.main) ? tr : state.update({ ...spec, selection });
}

/** The pairs around the cursor that are none before the next letter is there. */
function waiting({ text, start, end }: Field): Pair[] {
  if (start !== end) return [];
  const at = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
  const stop = text.indexOf("\n", start);
  return waitingPairs(text.slice(at, stop === -1 ? undefined : stop), at, start);
}

const seenLength = (state: EditorState) => visible(state, lookAt(state, state.selection.main.head)).text.length;

export function pressFormat({ state, dispatch }: Target, name: Format): void {
  if (isPlain(state)) return;
  const now = toField(state);
  const edit = toggleFormat(now, name);
  if (!edit) return;
  const { from, to, insert, start, end } = edit;
  const text = now.text.slice(0, from) + insert + now.text.slice(to);
  const after = { text, start, end };
  const isMark = name === "bold" || name === "italic" || name === "strike";
  const tr = change(state, isMark ? withOtherMarks(state, now, name, after) : after, false);
  // In the middle of a word there can be no signs for italic text.
  if (isMark && start === end && !state.field(revealed) && seenLength(tr.state) > seenLength(state)) return;
  dispatch(tr);
}

const setEntered = StateEffect.define<Step[]>();
interface Step extends Entered {
  held: Pair[];
}
/** What the last Enters did in the text, for a Backspace right after them. */
const entered = StateField.define<Step[]>({
  create: () => [],
  update: (steps, tr) => tr.effects.find((effect) => effect.is(setEntered))?.value ?? steps,
});
/** So many characters of earlier texts are remembered. */
const MAX_REMEMBERED = 1_000_000;

/** As many of the steps, the latest first, as are to be remembered. The last one always is. */
function latest(steps: Step[]): Step[] {
  let size = 0;
  const first = steps.findLastIndex(({ before, after }) => (size += before.text.length + after.text.length) > MAX_REMEMBERED);
  return steps.slice(Math.min(first + 1, steps.length - 1));
}

/** The text with a cursor that was not in it. */
function tidyText(state: EditorState): Field {
  const { from: at, to, text } = state.doc.lineAt(state.field(held)[0]!.from);
  const pairs = isPlain(state) ? state.field(held) : lookAt(state, at).pairs;
  const old = pairs.map((pair) => asOld(text, shiftPair(pair, -at)));
  const settled = settle(text, null, old, [], [state.selection.main.head - at]);
  const cursor = at + settled.places[0]!;
  return { text: state.sliceDoc(0, at) + settled.text + state.sliceDoc(to), start: cursor, end: cursor };
}

/** The text without formats in which nothing is written yet. Enter ends them. */
function withoutBlank(state: EditorState): Field {
  const inside = ({ start, end }: Pair) => state.sliceDoc(start, end);
  const blank = state.field(held).filter((pair) => /^[\s*_~]*$/.test(inside(pair)));
  if (blank.length > 0) {
    const signs = blank.flatMap(({ from, start, end, to }) => [{ from, to: start }, { from: end, to }]);
    return withoutBlank(state.update({ changes: signs.filter(({ from, to }) => from < to) }).state);
  }
  // Only a format that ends at the cursor goes on. The signs of others would stay alone in one of the lines.
  const { head } = state.selection.main;
  const goesOn = ({ start, end }: Pair) =>
    /^\S*[\p{L}\p{N}]/u.test(state.sliceDoc(start, Math.max(start, head))) && /^[*_~]*$/.test(state.sliceDoc(head, end));
  return state.field(held).every(goesOn) ? toField(state) : tidyText(state);
}

export function pressEnter({ state, dispatch }: Target): boolean {
  if (isPlain(state)) {
    dispatch(state.update(state.replaceSelection("\n"), { userEvent: "input", scrollIntoView: true }));
    return true;
  }
  const before = toField(state);
  const now = withoutBlank(state);
  const edit = enterKey(now) ?? { from: now.start, to: now.end, insert: "\n", start: now.start + 1, end: now.start + 1 };
  const text = now.text.slice(0, edit.from) + edit.insert + now.text.slice(edit.to);
  const after = { text, start: edit.start, end: edit.end };
  const steps = latest([...state.field(entered), { before, after, held: state.field(held) }]);
  dispatch(change(state, after, true, [setEntered.of(steps)]));
  return true;
}

function remove(state: EditorState, from: number, to: number, cursor: number): Transaction {
  return state.update({ changes: { from, to }, selection: { anchor: cursor }, scrollIntoView: true, userEvent: "delete" });
}

export const pressBackspace =
  (unit: "character" | "word" = "character") =>
  ({ state, dispatch }: Target): boolean => {
    if (isPlain(state)) return false;
    const { empty, from, to, head } = state.selection.main;
    const back = unit === "character" && takeEnterBack(toField(state), state.field(entered));
    if (back) {
      const { before, held } = back.taken;
      dispatch(change(state, before, true, [setHeld.of(held), setEntered.of(back.entered)]));
      return true;
    }
    if (!empty) {
      dispatch(remove(state, from, to, from));
      return true;
    }
    const line = lookAt(state, head);
    const end = skip(line, head, -1);
    if (line.start && !showsStart(line) && end <= line.content) {
      // First the item or heading goes, and then the line break before it.
      const start = line.from + line.start.indent.length;
      dispatch(remove(state, start, line.content, Math.max(start, head - (line.content - start))));
      return true;
    }
    const start = step(state, head, -1, unit);
    if (start < end) {
      dispatch(remove(state, start, end, start));
      return true;
    }
    // At the start of the text only the format is left to take away.
    const rest = withoutBlank(state);
    if (rest.text !== state.doc.toString()) dispatch(change(state, rest, true));
    return true;
  };

export const pressDelete =
  (unit: "character" | "word" = "character") =>
  ({ state, dispatch }: Target): boolean => {
    if (isPlain(state)) return false;
    const { empty, from, to, head } = state.selection.main;
    const start = empty ? skip(lookAt(state, head), head, 1) : from;
    const end = empty ? step(state, head, 1, unit) : to;
    if (start < end) dispatch(remove(state, start, end, empty ? head : from));
    return true;
  };

/** The arrow keys to the left and right. */
export const pressArrow =
  (dir: 1 | -1, unit: "character" | "word", isExtending: boolean) =>
  ({ state, dispatch }: Target): boolean => {
    if (isPlain(state)) return false;
    const { empty, from, to, anchor, head } = state.selection.main;
    if (isExtending) {
      dispatch(state.update({ selection: { anchor, head: step(state, head, dir, unit) }, scrollIntoView: true }));
      return true;
    }
    const place = empty || unit === "word" ? step(state, head, dir, unit) : dir > 0 ? to : from;
    dispatch(state.update({ selection: { anchor: placeAt(state, place) }, scrollIntoView: true }));
    return true;
  };

export function selectAll({ state, dispatch }: Target): boolean {
  dispatch(state.update({ selection: { anchor: 0, head: state.doc.length } }));
  return true;
}

/** Whoever types the closing signs right in front of the hidden ones ends the format there. */
function typedOver(state: EditorState): Transaction | null {
  const { head } = state.selection.main;
  const line = lookAt(state, head);
  const text = state.sliceDoc(line.from, line.to);
  const at = head - line.from;
  const from = at - /(\**|_*|~*)$/.exec(text.slice(0, at))![0].length;
  const run = /^(\*+|_+|~+)/.exec(text.slice(from))?.[0] ?? "";
  // The run has the sign twice now: once hidden and once typed.
  const size = run.length / 2;
  const isEnd = ({ start, end, to }: Pair) =>
    to - end === size && start < line.from + from && end >= line.from + from && to <= line.from + from + run.length;
  const pair = line.pairs.find(isEnd);
  if (!pair || line.shown.includes(pair) || !/\S/.test(charBefore(text, from)) || /[*_~]/.test(charBefore(text, from))) return null;
  const end = line.from + from + size;
  return state.update({
    changes: { from: end, to: end + size },
    selection: { anchor: end },
    effects: setHeld.of([]),
    annotations: isRight.of(true),
    userEvent: "input.type",
    scrollIntoView: true,
  });
}

/** Writes in the place of the selection. Signs that this turns into a format are a step of their own, for Ctrl+Z. */
export function typeText(target: Target, text: string): void {
  const kindOf = ({ start }: ShownLine) => start?.kind;
  const before = kindOf(lookAt(target.state, target.state.selection.main.head));
  target.dispatch(
    target.state.update(target.state.replaceSelection(text), { userEvent: "input.type", scrollIntoView: true }),
  );
  if (isPlain(target.state)) return;
  const over = /[*_~]/.test(text) && typedOver(target.state);
  if (over) return target.dispatch(over);
  const { state } = target;
  const { head } = state.selection.main;
  const typed = { from: head - text.length, to: head };
  if (state.sliceDoc(typed.from, head) !== text) return;
  const line = lookAt(state, head);
  const isTyped = (from: number, to: number) => from < typed.to && typed.from < to;
  const pair =
    /[*_~]/.test(text) &&
    line.pairs.find((pair) => !line.shown.includes(pair) && (isTyped(pair.from, pair.start) || isTyped(pair.end, pair.to)));
  const isStart = line.start && kindOf(line) !== before && !showsStart(line) && isTyped(line.from, line.content);
  if (!pair && !isStart) return;
  const piece = pair ? { from: pair.from, to: pair.to, isLine: false } : { from: line.from, to: line.to, isLine: true };
  target.dispatch(state.update({ effects: conceal.of(piece), annotations: isolateHistory.of("full") }));
}

/** Shows the signs of the formatted text at a place, and selects the word there. */
export function showSigns({ state, dispatch }: Target, place: number): void {
  if (isPlain(state)) return;
  const word = wordAt(state, place);
  if (!word) return;
  const line = lookAt(state, place);
  const around = line.pairs.filter((pair) => pair.start <= word.from && word.to <= pair.end);
  // With a part of the word in it, too.
  const pair = around.at(-1) ?? line.pairs.find((pair) => pair.from < word.to && word.from < pair.to);
  const isSigns = (from: number, to: number) => /^[*_~]*$/.test(state.sliceDoc(from, to));
  const outer = pair && line.pairs.find((one) => one.from <= pair.from && one.to >= pair.to && isSigns(one.from, pair.from) && isSigns(pair.to, one.to));
  const piece = outer
    ? { from: outer.from, to: outer.to, isLine: false }
    : line.start && { from: line.from, to: line.to, isLine: true };
  const selection = { anchor: Math.max(word.from, piece?.from ?? 0), head: Math.min(word.to, piece?.to ?? Infinity) };
  dispatch(state.update({ selection, effects: piece ? reveal.of(piece) : [] }));
}

/** The cursor before a step. CodeMirror knows only roughly where it was after one that is done again. */
const cursorWas = StateEffect.define<SelectionRange>();

/** Goes back or forward one step that can be seen. */
const travel =
  (command: StateCommand) =>
  (target: Target): boolean => {
    for (let goesOn = true; goesOn; ) {
      goesOn = false;
      command({
        state: target.state,
        dispatch: (tr) => {
          goesOn = tr.effects.some((effect) => effect.is(tidied));
          const was = tr.effects.findLast((effect) => effect.is(cursorWas));
          const selection = was ? (was.value as SelectionRange) : undefined;
          target.dispatch(selection ? tr.startState.update(tr, { selection, sequential: true, filter: false }) : tr);
        },
      });
    }
    return true;
  };
export const pressUndo = travel(undo);
export const pressRedo = travel(redo);

const effectsForUndo = invertedEffects.of((tr) => {
  const isTravel = tr.isUserEvent("undo") || tr.isUserEvent("redo");
  const effects: StateEffect<unknown>[] = tr.effects.flatMap((effect): StateEffect<unknown>[] => {
    if (effect.is(conceal)) return [reveal.of(effect.value)];
    if (effect.is(reveal) && isTravel) return [conceal.of(effect.value)];
    return effect.is(tidied) ? [effect] : [];
  });
  if (!tr.docChanged) return effects;
  const { startState } = tr;
  return [...effects, setHeld.of(startState.field(held)), cursorWas.of(startState.selection.main)];
});

/** All of it, for the state of a text field. */
export const writing: Extension = [history(), plain, held, revealed, entered, keepSignsRight, effectsForUndo];
