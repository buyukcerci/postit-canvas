import {
  charAfter,
  charBefore,
  hasWord,
  isDivider,
  isWordChar,
  readLineStart,
  readLiterals,
  readPairs,
  withSign,
  type LineStart,
  type Mark,
  type Pair,
} from "./markup";

/**
 * What the format buttons and the Enter key do with the text of a note while it
 * is being written. Everything here only says what to change in the text field.
 */

/** The text in the field with the selection, or with the cursor when both ends are the same. */
export interface Field {
  text: string;
  start: number;
  end: number;
}

/**
 * Puts `insert` in the place of what is between `from` and `to`, and selects `start` to
 * `end` then. When there is nothing to insert or to replace, only the cursor moves.
 */
export interface Edit {
  from: number;
  to: number;
  insert: string;
  start: number;
  end: number;
}

export type LineFormat = LineStart["kind"];
export type Format = Mark | LineFormat;

const SIGNS: Record<Mark, string> = { bold: "**", italic: "*", strike: "~~" };

interface Line {
  /** Where the line begins in the text. */
  at: number;
  text: string;
  start: LineStart | null;
}

export interface Stretch {
  from: number;
  to: number;
}

export interface Change {
  at: number;
  remove: number;
  insert: string;
  /** Whether a cursor at this place goes on behind the insertion. */
  push: boolean;
}

function lineAt(text: string, place: number): Line {
  const at = place === 0 ? 0 : text.lastIndexOf("\n", place - 1) + 1;
  const end = text.indexOf("\n", at);
  const line = text.slice(at, end === -1 ? undefined : end);
  return { at, text: line, start: readLineStart(line) };
}

/** The lines with a part of the selection. A line of which only the start is reached is not one of them. */
function linesOf({ text, start, end }: Field): Line[] {
  const lines = [lineAt(text, start)];
  for (;;) {
    const { at, text: line } = lines.at(-1)!;
    const next = at + line.length + 1;
    if (next >= end) return lines;
    lines.push(lineAt(text, next));
  }
}

/** Joins the changes to one, so that one Ctrl+Z takes all of them back. */
function toEdit(field: Field, changes: Change[]): Edit | null {
  if (changes.length === 0) return null;
  const sorted = changes.toSorted((a, b) => a.at - b.at);
  const from = sorted[0]!.at;
  const to = Math.max(...sorted.map(({ at, remove }) => at + remove));

  let insert = "";
  let read = from;
  for (const change of sorted) {
    insert += field.text.slice(read, change.at) + change.insert;
    read = change.at + change.remove;
  }
  insert += field.text.slice(read, to);

  const move = (place: number): number => {
    let shift = 0;
    for (const { at, remove, insert, push } of sorted) {
      const end = at + remove;
      if (place < at || (place === at && !push && remove === 0)) break;
      if (place >= end) shift += insert.length - remove;
      else return place === at && !push ? at + shift : at + shift + insert.length;
    }
    return place + shift;
  };
  return { from, to, insert, start: move(field.start), end: move(field.end) };
}

// Bold, italic and strikethrough

/** The part of a line after its signs, with the part of the selection in it. Places count from its start. */
interface Part extends Stretch {
  at: number;
  text: string;
  pairs: Pair[];
}

/** Without the spaces around the selected text: a sign beside a space is none. */
function selectedParts(field: Field): Part[] {
  const parts: Part[] = [];
  for (const line of linesOf(field)) {
    const length = line.start?.length ?? 0;
    const at = line.at + length;
    const text = line.text.slice(length);
    let from = Math.max(0, field.start - at);
    let to = Math.min(text.length, field.end - at);
    while (from < to && /\s/.test(text[from]!)) from++;
    while (from < to && /\s/.test(text[to - 1]!)) to--;
    if (from >= to) continue;
    const pairs = readPairs(text);
    // Half a sign is not a part of the text.
    for (const pair of pairs) {
      if (from > pair.from && from < pair.start) from = pair.start;
      if (to > pair.end && to < pair.to) to = pair.end;
    }
    parts.push({ at, text, pairs, from, to: Math.max(from, to) });
  }
  return parts;
}

/** The part with the cursor. It is not a stretch yet: that depends on what is around the cursor. */
function partAtCursor(field: Field): Part {
  const line = lineAt(field.text, field.start);
  const length = line.start?.length ?? 0;
  const at = line.at + length;
  const text = line.text.slice(length);
  const from = Math.max(0, field.start - at);
  return { at, text, pairs: readPairs(text), from, to: from };
}

/** Whether there is nothing but signs of one kind, the first or the last ones of their pairs. */
function areSigns(pairs: Pair[], which: "first" | "last", from: number, to: number): boolean {
  for (let at = from; at < to; at++) {
    const isSign = pairs.some((pair) =>
      which === "first" ? pair.from <= at && at < pair.start : pair.end <= at && at < pair.to,
    );
    if (!isSign) return false;
  }
  return true;
}

/**
 * Single signs that are shown as they are, because they are around something like "...".
 * Those that end at the cursor are its way out like any others, or it would get more of them.
 */
function loosePairs(text: string, pairs: Pair[], cursor: number): Pair[] {
  // Only at the end of a word: in *.jpg;*.png the second star ends nothing.
  const signs = /^([*_~]+)[^\s\p{L}\p{N}]*(?:\s|$)/u.exec(text.slice(cursor))?.[1] ?? "";
  if (!signs || !/\S/.test(charBefore(text, cursor))) return [];
  const isLoose = (at: number) =>
    !pairs.some((pair) => (pair.from <= at && at < pair.start) || (pair.end <= at && at < pair.to));
  const found: Pair[] = [];
  for (let end = cursor; end < cursor + signs.length; end++) {
    if (text[end] === "~" || !isLoose(end)) continue;
    const limit = found.at(-1)?.from ?? cursor;
    for (let from = limit - 1; from >= 0; from--) {
      if (text[from] !== text[end] || !isLoose(from)) continue;
      const inside = text.slice(from + 1, cursor);
      if (/^\S/.test(inside) && /[^\s*_~]/.test(inside) && !isWordChar(charBefore(text, from))) {
        found.push({ mark: "italic", from, start: from + 1, end, to: end + 1 });
      }
      break;
    }
  }
  return found;
}

/**
 * How the cursor gets out of a mark when only closing signs follow, or out of all of them
 * when no mark is given. A space that was typed before the signs has to go behind them.
 */
function wayOut({ text, pairs, from: cursor }: Part, mark?: Mark): Edit | null {
  const spaces = cursor - text.slice(0, cursor).trimEnd().length;
  // In **a *b* |*c*** the next sign begins something. Without the space it would seem to end it.
  const isBefore = pairs.some((pair) => pair.from <= cursor && cursor < pair.start);
  const canSkip = spaces > 0 && !isBefore && /[*_~]/.test(text[cursor] ?? "");
  for (const skipped of canSkip ? [0, spaces] : [0]) {
    const at = cursor - skipped;
    const line = text.slice(0, at) + text.slice(cursor);
    const read = skipped > 0 ? readPairs(line) : pairs;
    const all = [...read, ...loosePairs(line, read, at)];
    const ends = all
      .filter((pair) => !mark || pair.mark === mark)
      .filter((pair) => pair.start <= at && at < pair.to && areSigns(all, "last", at, pair.end))
      .map((pair) => pair.to);
    if (ends.length === 0) continue;
    const signs = line.slice(at, Math.max(...ends));
    const end = cursor + signs.length;
    if (skipped === 0) return { from: end, to: end, insert: "", start: end, end };
    return { from: at, to: end, insert: signs + text.slice(at, cursor), start: end, end };
  }
  return null;
}

/** Where the cursor gets into a mark when it is right outside of its signs. */
function wayIn({ pairs, from: cursor }: Part, mark: Mark): Edit | null {
  for (const pair of pairs.filter((pair) => pair.mark === mark)) {
    const isBehind = pair.to <= cursor && areSigns(pairs, "last", pair.to, cursor);
    const isBefore = cursor <= pair.from && areSigns(pairs, "first", cursor, pair.from);
    if (!isBehind && !isBefore) continue;
    const at = isBehind ? pair.end : pair.start;
    return { from: at, to: at, insert: "", start: at, end: at };
  }
  return null;
}

function blankAround({ text, from: cursor }: Part): Stretch {
  const from = text.slice(0, cursor).trimEnd().length;
  return { from, to: text.length - text.slice(cursor).trimStart().length };
}

function pairAround({ pairs, from: cursor }: Part, mark: Mark): Pair | undefined {
  return pairs.find((pair) => pair.mark === mark && pair.from < cursor && cursor < pair.to);
}

/** The pairs that the next typed letter would be in. Some of them have nothing in them yet. */
function pairsOfNextLetter({ text, from: cursor }: Part): Pair[] {
  return pairsWithLetter(text, cursor).filter((pair) => pair.start <= cursor && cursor <= pair.end);
}

/** All pairs that there would be in a line with one more letter at the cursor, at their places without it. */
export function pairsWithLetter(text: string, cursor: number): Pair[] {
  // Between a minus and its number only a digit goes on with the number.
  const typed = /[+\-−]$/.test(text.slice(0, cursor)) && /^\p{N}/u.test(text.slice(cursor)) ? "0" : "x";
  const move = (place: number) => (place > cursor ? place - 1 : place);
  const line = `${text.slice(0, cursor)}${typed}${text.slice(cursor)}`;
  return readPairs(line).map(({ mark, from, start, end, to }) => ({
    mark,
    from: move(from),
    start: move(start),
    end: move(end),
    to: move(to),
  }));
}

/** Whether a pair has nothing but signs in it. */
function isEmpty({ text }: Part, { start, end }: Pair): boolean {
  return /^[*_~]*$/.test(text.slice(start, end));
}

function shifted(edit: Edit, by: number): Edit {
  const { from, to, insert, start, end } = edit;
  return { from: from + by, to: to + by, insert, start: start + by, end: end + by };
}

/** Emoji count as letters here. Some are made of several, with a joiner between them. */
function isInWord(char: string): boolean {
  return isWordChar(char) || /[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d]/u.test(char);
}

/** Grows the stretch to whole words. */
export function toWords(text: string, { from, to }: Stretch): Stretch {
  for (let char; (char = charBefore(text, from)) && isInWord(char); ) from -= char.length;
  for (let char; (char = charAfter(text, to)) && isInWord(char); ) to += char.length;
  return { from, to };
}

/** What a button works on when nothing is selected: the word at the cursor, or nothing. */
function aroundCursor({ text, pairs, from: cursor }: Part): Stretch {
  const touches = ({ from, to }: Stretch) => from <= cursor && cursor <= to;
  const literal = readLiterals(text).find(touches);
  if (literal) return literal;
  // Right in front of the sign of a word, as in %50, the cursor is at the word as well.
  const isBefore = !isInWord(charAfter(text, cursor)) && withSign(text, cursor + 1) === cursor;
  const at = isBefore ? cursor + 1 : cursor;
  const word = toWords(text, { from: at, to: at });
  return word.from < word.to ? { ...word, from: withSign(text, word.from) } : (pairs.find(touches) ?? word);
}

/** Whether all of the text in the stretch has the mark. Quotes around it cannot be italic. */
function hasMark(part: Part, mark: Mark): boolean {
  const { text, pairs } = part;
  const { from, to } = mark === "italic" ? withoutQuotes(part) : part;
  const isSign = new Uint8Array(text.length);
  const isMarked = new Uint8Array(text.length);
  for (const pair of pairs) {
    isSign.fill(1, pair.from, pair.start).fill(1, pair.end, pair.to);
    if (pair.mark === mark) isMarked.fill(1, pair.start, pair.end);
  }
  let found = false;
  for (let at = from; at < to; at++) {
    if (isSign[at] || /\s/.test(text[at]!)) continue;
    if (!isMarked[at]) return false;
    found = true;
  }
  return found;
}

/** Signs right around the stretch that show nothing (yet), as with the cursor in "**|**". */
function looseSigns({ text, pairs, from, to }: Part, mark: Mark): { size: number } | null {
  const size = SIGNS[mark].length;
  if (pairs.some((pair) => pair.start === from || pair.end === to || pair.to === from || pair.from === to)) {
    return null;
  }
  for (const char of mark === "italic" ? ["*", "_"] : [SIGNS[mark][0]!]) {
    let left = 0;
    let right = 0;
    while (text[from - left - 1] === char) left++;
    while (text[to + right] === char) right++;
    const fits = (count: number) => count === size || (char === "*" && count === 3);
    if (fits(left) && fits(right)) return { size };
  }
  return null;
}

/** Grows the stretch until it has all or nothing of each pair, because signs cannot cross. */
function withWholePairs(pairs: Pair[], { from, to }: Stretch, joined?: Mark): Stretch {
  for (let changed = true; changed; ) {
    changed = false;
    for (const pair of pairs) {
      const isApart = pair.to < from || pair.from > to;
      const isBeside = pair.to === from || pair.from === to;
      const isWithin = pair.from >= from && pair.to <= to;
      const isAround = pair.start <= from && pair.end >= to;
      if (isApart || isWithin) continue;
      if (pair.mark !== joined && (isBeside || isAround)) continue;
      from = Math.min(from, pair.from);
      to = Math.max(to, pair.to);
      changed = true;
    }
  }
  return { from, to };
}

function remove(from: number, to: number): Change {
  return { at: from, remove: to - from, insert: "", push: false };
}

function withoutSigns(pair: Pair): Change[] {
  return [remove(pair.from, pair.start), remove(pair.end, pair.to)];
}

function addMark(part: Part, mark: Mark): Change[] {
  // Between empty signs the text is still to be written.
  if (part.from === part.to) return signsAround(part, mark);
  // Single stars work only around whole words, and not with a quote or bracket inside of them.
  return (
    [part, toWords(part.text, part), withoutQuotes(part), overSigns(part)]
      .map((stretch) => signsAround({ ...part, ...withWholePairs(part.pairs, stretch, mark) }, mark))
      .find((changes) => works(part, mark, true, changes)) ?? []
  );
}

/** Grows the stretch to whole words, also where signs are in the middle of them. */
function overSigns({ text, pairs, ...stretch }: Part): Stretch {
  let { from, to } = toWords(text, stretch);
  for (let changed = true; changed; ) {
    changed = false;
    for (const pair of pairs) {
      const isBefore = from === pair.start || from === pair.to;
      const isAfter = to === pair.end || to === pair.from;
      if (!isBefore && !isAfter) continue;
      ({ from, to } = toWords(text, { from: isBefore ? pair.from : from, to: isAfter ? pair.to : to }));
      changed = true;
    }
  }
  return { from, to };
}

/** Without what is not a letter, number or emoji at both ends. */
function withoutQuotes({ text, from, to }: Part): Stretch {
  while (from < to && !isInWord(charAfter(text, from))) from++;
  while (from < to && !isInWord(charBefore(text, to))) to--;
  return { from, to };
}

function signsAround({ pairs, from, to }: Part, mark: Mark): Change[] {
  const old = pairs.filter((pair) => pair.mark === mark && pair.from >= from && pair.to <= to);
  return [
    { at: from, remove: 0, insert: SIGNS[mark], push: true },
    ...old.flatMap(withoutSigns),
    { at: to, remove: 0, insert: SIGNS[mark], push: false },
  ];
}

/** Whether the stretch has the mark after the changes, or not, and every sign in the line is still a sign. */
function works(part: Part, mark: Mark, isOn: boolean, changes: Change[]): boolean {
  const edit = toEdit({ text: part.text, start: part.from, end: part.to }, changes)!;
  const text = part.text.slice(0, edit.from) + edit.insert + part.text.slice(edit.to);
  const pairs = readPairs(text);
  const isMarked = hasMark({ ...part, text, pairs, from: edit.start, to: edit.end }, mark);
  return isMarked === isOn && withoutPairs(text, pairs) === withoutPairs(part.text, part.pairs);
}

function withoutPairs(text: string, pairs: Pair[]): string {
  const signs = pairs.flatMap(({ from, start, end, to }) => [[from, start], [end, to]] as const);
  signs.sort(([a], [b]) => a - b);
  let rest = "";
  let read = 0;
  for (const [from, to] of signs) {
    rest += text.slice(read, from);
    read = to;
  }
  return rest + text.slice(read);
}

/** Takes the mark from the stretch only, or from all of the text around it where that does not work. */
function takeMark(part: Part, mark: Mark): Change[] {
  const pairs = part.pairs.filter(
    (pair) => pair.mark === mark && pair.from < part.to && pair.to > part.from,
  );
  return (
    [part, toWords(part.text, part)]
      .map((stretch) => splitPairs({ ...part, ...stretch }, pairs))
      .find((changes) => works(part, mark, false, changes)) ?? pairs.flatMap(withoutSigns)
  );
}

/** What is left and right of the stretch in the same pair keeps its mark. */
function splitPairs(part: Part, split: Pair[]): Change[] {
  const { text, pairs } = part;
  return split.flatMap((pair) => {
    const inside = pairs.filter((other) => other.from >= pair.start && other.to <= pair.end);
    const { from, to } = withWholePairs(
      inside,
      { from: Math.max(part.from, pair.start), to: Math.min(part.to, pair.end) },
    );
    const covering = inside.find((other) => other.start <= from && other.end >= to);
    const left = text.slice(pair.start, covering?.from ?? from);
    const right = text.slice(covering?.to ?? to, pair.end);
    const isText = (rest: string) => /[^\s*_~]/.test(rest);
    const changes: Change[] = [];
    const sign = text.slice(pair.from, pair.start);
    if (isText(left)) {
      const at = pair.start + left.trimEnd().length;
      changes.push({ at, remove: 0, insert: sign, push: true });
    } else changes.push(remove(pair.from, pair.start));
    if (isText(right)) {
      const at = pair.end - right.trimStart().length;
      changes.push({ at, remove: 0, insert: sign, push: false });
    } else changes.push(remove(pair.end, pair.to));
    return changes;
  });
}

function takeLooseSigns({ from, to }: Stretch, size: number): Change[] {
  return [remove(from - size, from), remove(to, to + size)];
}

/** In front of the signs of its line the cursor goes to the text first. */
function moved(field: Field, changes: Change[]): [Field, Change[]] {
  if (field.start !== field.end) return [field, changes];
  const place = Math.max(field.start, partAtCursor(field).at);
  return [{ ...field, start: place, end: place }, changes];
}

function toggleMark(field: Field, mark: Mark): Edit | null {
  const found = markChanges(field, mark);
  return Array.isArray(found) ? toEdit(...moved(field, found)) : found;
}

/** The changes that a button for bold, italic or struck text makes. An edit when only the cursor gets out or in. */
export function markChanges(field: Field, mark: Mark): Change[] | Edit | null {
  const inText = (part: Part, changes: Change[]) =>
    changes.map((change) => ({ ...change, at: part.at + change.at }));

  if (field.start === field.end) {
    const cursor = partAtCursor(field);
    const out = wayOut(cursor, mark);
    if (out) return shifted(out, cursor.at);
    const pair =
      pairAround(cursor, mark) ?? pairsOfNextLetter(cursor).find((pair) => pair.mark === mark);
    if (pair) return inText(cursor, withoutSigns(pair));
    const into = wayIn(cursor, mark);
    if (into) return shifted(into, cursor.at);
    const blank = { ...cursor, ...blankAround(cursor) };
    const isBlank = blank.from < blank.to && looseSigns(blank, mark);
    const part = isBlank ? blank : { ...cursor, ...aroundCursor(cursor) };
    const loose = looseSigns(part, mark);
    const changes = loose ? takeLooseSigns(part, loose.size) : addMark(part, mark);
    return inText(part, changes);
  }

  const parts = selectedParts(field);
  const isOn = parts.length > 0 && parts.every((part) => hasMark(part, mark));
  return parts.flatMap((part) => {
    if (isOn) return inText(part, takeMark(part, mark));
    if (hasMark(part, mark)) return [];
    const loose = parts.length === 1 && looseSigns(part, mark);
    return inText(part, loose ? takeLooseSigns(part, loose.size) : addMark(part, mark));
  });
}

// Headings, lists and checklists

const LINE_SIGNS: Record<LineFormat, string> = { heading: "# ", list: "- ", check: "- [ ] " };

/** Empty lines between the selected ones stay empty, and lines that separate stay as they are. */
function formattedLines(field: Field): Line[] {
  const lines = linesOf(field);
  const written = lines.filter(({ text }) => text.trim() && !isDivider(text));
  return written.length > 0 ? written : lines;
}

function toggleLines(field: Field, format: LineFormat): Edit | null {
  // With one more sign a line that separates would still be no item.
  const lines = formattedLines(field).filter(({ text }) => format !== "list" || !isDivider(text));
  const isOn = lines.every(({ start }) => start?.kind === format);
  const changes = lines
    .filter(({ start }) => isOn || start?.kind !== format)
    .map(({ at, text, start }): Change => {
      const indent = start?.indent ?? /^[ \t]*/.exec(text)![0];
      // A heading works only at the start of its line.
      const kept = format === "heading" && !isOn ? 0 : indent.length;
      const length = Math.max(start?.length ?? 0, indent.length);
      return {
        at: at + kept,
        remove: length - kept,
        insert: isOn ? "" : LINE_SIGNS[format],
        push: true,
      };
    });
  return toEdit(field, changes);
}

export function toggleFormat(field: Field, format: Format): Edit | null {
  if (format === "heading" || format === "list" || format === "check") {
    return toggleLines(field, format);
  }
  return toggleMark(field, format);
}

/** The formats at the cursor, or those that all of the selected text has. A click takes these away. */
export function formatsAt(field: Field): Format[] {
  const formats: Format[] = [];
  const isCursor = field.start === field.end;
  const cursor = partAtCursor(field);
  const next = isCursor ? pairsOfNextLetter(cursor) : [];
  const parts = isCursor ? [] : selectedParts(field);
  for (const mark of ["bold", "italic", "strike"] as const) {
    const isOn = isCursor
      ? next.some((pair) => pair.mark === mark)
      : parts.length > 0 && parts.every((part) => hasMark(part, mark));
    if (isOn) formats.push(mark);
  }
  const lines = formattedLines(field);
  const kind = lines[0]!.start?.kind;
  if (kind && lines.every(({ start }) => start?.kind === kind)) formats.push(kind);
  return formats;
}

/** What Enter makes of the text, with the cursor on the second line. */
interface Broken {
  text: string;
  cursor: number;
}

/**
 * What Enter does in a list: the next item, or the end of the list in an empty item. In the
 * middle and at the end of formatted text both lines have the formats, and where nothing was
 * written yet the formats end. Null when it does only what it always does.
 */
export function enterKey(field: Field): Edit | null {
  const broken = breakLine(field);
  return broken && toText(field.text, { text: broken.text, start: broken.cursor, end: broken.cursor });
}

/** What an Enter did: the field right before and right after it. */
export interface Entered {
  before: Field;
  after: Field;
}

/**
 * What Backspace does right after Enter: it takes back all of it, also the signs. The field
 * has to be just as one of these Enters left it. Null when it only does what it always does.
 * With the Enter to take back come those that can still be taken back after it.
 */
export function takeEnterBack<T extends Entered>(
  { text, start, end }: Field,
  entered: T[],
): { edit: Edit; taken: T; entered: T[] } | null {
  const isHere = ({ after }: T) => start === end && after.start === start && after.text === text;
  const last = entered.findLast(isHere);
  if (!last) return null;
  // Deleting never adds a line break. So only an Enter without a new one, like the end of a
  // list, can be reached again by deleting, and it is forgotten so that this never goes in circles.
  const lines = (field: Field) => field.text.split("\n").length;
  const canStay = lines(last.after) > lines(last.before);
  const rest = canStay ? entered : entered.filter((one) => !isHere(one));
  return { edit: toText(text, last.before), taken: last, entered: rest };
}

/** The edit that makes one text out of another. All of it is one step, for Ctrl+Z. */
export function toText(text: string, { text: next, start, end }: Field): Edit {
  const most = Math.min(text.length, next.length);
  let from = 0;
  while (from < most && text[from] === next[from]) from++;
  let kept = 0;
  while (kept < most - from && text.at(-1 - kept) === next.at(-1 - kept)) kept++;
  return { from, to: text.length - kept, insert: next.slice(from, next.length - kept), start, end };
}

/** So many formats without a text can be around each other. In a row of nothing but signs there can be thousands. */
const MAX_EMPTY = 20;

function breakLine(field: Field, empties = 0): Broken | null {
  const { text, start, end } = field;
  const line = lineAt(text, start);
  const { at } = line;
  // In the signs at its start, the line is no item any more after the break.
  if (start < at + (line.start?.length ?? 0)) return start === end ? null : breakAt(field, "");
  const item = line.start?.kind === "heading" ? null : line.start;
  const next = item ? `${item.indent}${item.sign} ${item.kind === "check" ? "[ ] " : ""}` : "";
  if (start !== end) {
    const rest = { text: text.slice(0, start) + text.slice(end), start, end: start };
    const past = cutsPair(field) ? null : goPast(rest);
    return (past && goOn(past, past.passed, next)) ?? breakAt(field, next);
  }

  const cursor = partAtCursor(field);
  const past = goPast(field);
  if (past) return goOn(past, past.passed, next) ?? breakAt(past, next) ?? plainBreak(past, next);
  const empty = pairsOfNextLetter(cursor).find((pair) => isEmpty(cursor, pair));
  if (empty && empties < MAX_EMPTY) {
    const place = cursor.at + empty.from;
    const rest = { text: text.slice(0, place) + text.slice(cursor.at + empty.to), start: place, end: place };
    return breakLine(rest, empties + 1) ?? plainBreak(rest, "");
  }
  if (item && !line.text.slice(item.length).trim()) {
    return { text: text.slice(0, at) + text.slice(at + line.text.length), cursor: at };
  }
  return breakAt(field, next);
}

/** Whether the selection has a part of one sign of a pair and not of the other one, or goes over several lines. */
function cutsPair(field: Field): boolean {
  const { at, text, pairs } = partAtCursor(field);
  const [from, to] = [field.start - at, field.end - at];
  const meets = (start: number, end: number) => from < end && start < to;
  return to > text.length || pairs.some((pair) => meets(pair.from, pair.start) !== meets(pair.end, pair.to));
}

/** The text with the cursor behind the closing signs that follow it, if there are any, and how many those are. */
function goPast(field: Field): (Field & { passed: number }) | null {
  const cursor = partAtCursor(field);
  const out = wayOut(cursor);
  if (!out) return null;
  const { from, to, insert, end } = shifted(out, cursor.at);
  return { text: field.text.slice(0, from) + insert + field.text.slice(to), start: end, end, passed: to - field.start };
}

/** Starts the formats that end right before the cursor again on the next line, unless this line goes on. */
function goOn(field: Field, passed: number, next: string): Broken | null {
  const { text, pairs, from: cursor } = partAtCursor(field);
  if (text.slice(cursor).trim()) return null;
  const end = text.slice(0, cursor).trimEnd().length;
  const ended = pairs.filter(({ to, end: from }) => to <= end && from >= end - passed);
  if (ended.length === 0) return null;
  const signs = ended.map((pair) => text.slice(pair.from, pair.start));
  const before = `${field.text.slice(0, field.start)}\n${next}${signs.join("")}`;
  return { text: before + signs.toReversed().join("") + field.text.slice(field.start), cursor: before.length };
}

function plainBreak({ text, start, end }: Field, next: string): Broken {
  const before = `${text.slice(0, start)}\n${next}`;
  return { text: before + text.slice(end), cursor: before.length };
}

/** Puts a line break in the place of the selection. The formats around it end before it and begin again after it. */
function breakAt(field: Field, next: string): Broken | null {
  const plain = next ? plainBreak(field, next) : null;
  const first = partAtCursor(field);
  const last = partAtCursor({ ...field, start: field.end });
  const isInStart = field.start < first.at;
  const left = isInStart ? "" : endMarks(first);
  // In the signs at the start of its line there is no format to go on with.
  const right =
    field.end < last.at
      ? { text: field.text.slice(field.end, last.at) + last.text, start: 0 }
      : beginMarks(last);
  if (left === null || !right) return plain;
  const before = `${field.text.slice(0, isInStart ? field.start : first.at)}${left}\n${next}`;
  const { text } = field;
  const broken = {
    text: before + right.text + text.slice(last.at + last.text.length),
    cursor: before.length + right.start,
  };
  const usual = plainBreak(field, next);
  return broken.text === usual.text && broken.cursor === usual.cursor ? plain : broken;
}

/** The part before the cursor, with an end for all formats around it. Null when that cannot be written. */
function endMarks({ text, pairs, from: cursor }: Part): string | null {
  let end = cursor;
  // Half a sign goes to the next line, or is one that ends here.
  for (const pair of pairs) if (pair.from < end && end < pair.start) end = pair.from;
  for (const pair of pairs) if (pair.end < end && end < pair.to) end = pair.end;
  const open = pairs.filter((pair) => pair.start <= end && end < pair.to);
  if (open.length === 0) return text.slice(0, end);
  const [kept, dropped] = partition(open, (pair) => canMark(pair.mark, text.slice(pair.start, end)));
  return write(text, kept, (signOf) => {
    let line = text.slice(0, end);
    for (const pair of open.toReversed()) {
      const sign = kept.includes(pair) ? signOf(pair) : "";
      line = line.slice(0, pair.from) + sign + line.slice(pair.start);
    }
    const written = line.trimEnd();
    const closing = kept.toReversed().map(signOf).join("");
    return written + closing + line.slice(written.length);
  }, lookOf(text.slice(0, end), pairs, dropped));
}

/** The part after the cursor, with a new start for all formats around it, and where its text starts. */
function beginMarks({ text, pairs, from: cursor }: Part): { text: string; start: number } | null {
  let from = cursor;
  for (const pair of pairs) if (pair.from < from && from < pair.start) from = pair.start;
  for (const pair of pairs) if (pair.end < from && from < pair.to) from = pair.end;
  const open = pairs.filter((pair) => pair.from < from && from <= pair.end);
  if (open.length === 0) return { text: text.slice(from), start: 0 };
  const [kept, dropped] = partition(open, (pair) => canMark(pair.mark, text.slice(from, pair.end)));
  let start = 0;
  const line = write(text, kept, (signOf) => {
    let line = text;
    // The outer ones end last.
    for (const pair of open) {
      const sign = kept.includes(pair) ? signOf(pair) : "";
      line = line.slice(0, pair.end) + sign + line.slice(pair.to);
    }
    // Counted now, because the sign of a format that has ended may have been before them.
    const spaces = line.slice(from).length - line.slice(from).trimStart().length;
    const opening = kept.map(signOf).join("");
    start = kept.length > 0 ? spaces + opening.length : 0;
    return line.slice(from, from + spaces) + opening + line.slice(from + spaces);
  }, lookOf(text, pairs, dropped, from));
  if (line === null) return null;
  // The text may begin with a format of its own.
  const written = readPairs(line);
  while (start > 0 && areSigns(written, "first", start, start + 1)) start++;
  return { text: line, start };
}

function partition<T>(all: T[], isFirst: (item: T) => boolean): [T[], T[]] {
  return [all.filter(isFirst), all.filter((item) => !isFirst(item))];
}

/** Whether there is something in the text that can have the mark. Italic needs a letter or number. */
function canMark(mark: Mark, text: string): boolean {
  return mark === "italic" ? hasWord(text) : /[^\s*_~]/.test(text);
}

/**
 * Tries the signs that the user has written, and then "_" for italic text that starts with
 * something that a single star cannot stand before. Null when neither gives the wanted look.
 */
function write(
  text: string,
  kept: Pair[],
  line: (signOf: (pair: Pair) => string) => string,
  look: string,
): string | null {
  const usual = ({ from, start }: Pair) => text.slice(from, start);
  const isUnderlined = (pair: Pair) => pair.mark === "italic";
  const ways = [usual, (pair: Pair) => (isUnderlined(pair) ? "_" : usual(pair))];
  for (const signOf of kept.some(isUnderlined) ? ways : [usual]) {
    const written = line(signOf);
    if (lookOf(written, readPairs(written)) === look) return written;
  }
  return null;
}

/** Every character that is seen from a place on, with its marks. The `dropped` pairs give none. */
function lookOf(text: string, pairs: Pair[], dropped: Pair[] = [], from = 0): string {
  const isSign = new Uint8Array(text.length);
  const marks = new Uint8Array(text.length);
  const bits: Record<Mark, number> = { bold: 1, italic: 2, strike: 4 };
  for (const pair of pairs) {
    isSign.fill(1, pair.from, pair.start).fill(1, pair.end, pair.to);
    if (dropped.includes(pair)) continue;
    for (let at = pair.start; at < Math.min(pair.end, text.length); at++) marks[at]! |= bits[pair.mark];
  }
  let look = "";
  for (let at = from; at < text.length; at++) {
    if (!isSign[at] && /\S/.test(text[at]!)) look += text[at]! + marks[at];
  }
  return look;
}
