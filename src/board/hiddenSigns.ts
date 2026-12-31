import {
  hasText,
  isDivider,
  readLineStart,
  readPairs,
  type LineStart,
  type Mark,
  type Pair,
} from "./markup";
import { pairsWithLetter, toWords, type Stretch } from "./markupEdits";

/**
 * An open note shows its formats and not the signs for them. Here is which signs are hidden
 * while the text is written, and what becomes of them when the text around them changes: a sign
 * that was hidden never comes into view by itself. All places count from the start of the text.
 */

/** How a line of an open note looks. */
export interface LineLook {
  /** The heading or item that the line is, unless its signs are shown as they were typed. */
  start: LineStart | null;
  /** Where the text after the signs at the start of the line begins. */
  content: number;
  pairs: Pair[];
}

const by = ({ mark, from, start, end, to }: Pair, shift: number): Pair => ({
  mark,
  from: from + shift,
  start: start + shift,
  end: end + shift,
  to: to + shift,
});

/** The last lines that were read. A line of a megabyte takes a while. */
const read: { text: string; pairs: Pair[] }[] = [];
function pairsOf(text: string): Pair[] {
  const known = read.find((one) => one.text === text);
  if (known) return known.pairs;
  const pairs = readPairs(text);
  read.unshift({ text, pairs });
  if (read.length > 50) read.pop();
  return pairs;
}

/** Whether two signs are in the same run, such as the first and the last two stars of "***". */
function isSameSign(text: string, a: Stretch, b: Stretch): boolean {
  const run = text.slice(Math.min(a.from, b.from), Math.max(a.to, b.to));
  return run === run[0]!.repeat(run.length);
}

const first = ({ from, start }: Pair): Stretch => ({ from, to: start });
const last = ({ end, to }: Pair): Stretch => ({ from: end, to });

function isSame(text: string, a: Pair, b: Pair): boolean {
  return a.mark === b.mark && isSameSign(text, first(a), first(b)) && isSameSign(text, last(a), last(b));
}

/**
 * Reads a line that begins at `at`. `cursor` is null when the cursor is somewhere else. The
 * `held` pairs are signs around text that is still being written, such as "**bold **" with the
 * cursor behind the space, or with nothing in them yet. They count only while the cursor is there.
 */
export function readLine(line: string, at: number, cursor: number | null, held: Pair[] = []): LineLook {
  const found = readLineStart(line);
  const start = found && (cursor !== null || hasText(found.kind, line.slice(found.length))) ? found : null;
  const content = start?.length ?? 0;
  const text = line.slice(content);
  const shift = at + content;
  let pairs = pairsOf(text);
  const mine = held.filter(({ from, to }) => from >= shift && to <= at + line.length).map((pair) => by(pair, -shift));
  if (mine.length > 0) {
    const place = cursor === null ? -1 : cursor - shift;
    const usual = pairs;
    if (place >= 0) {
      pairs = pairsWithLetter(text, place).filter(
        (pair) => mine.some((one) => isSame(text, one, pair)) || usual.some((one) => isSame(text, one, pair)),
      );
    }
    const missing = mine.filter((one) => !pairs.some((pair) => isSame(text, one, pair)));
    pairs = [...pairs, ...missing].sort((a, b) => a.from - b.from || b.to - a.to);
  }
  return { start, content: shift, pairs: pairs.map((pair) => by(pair, shift)) };
}

/** A pair of signs after a change. One that was deleted is null, and then its place counts. */
export interface OldPair {
  mark: Mark;
  signs: [string, string];
  open: Stretch | null;
  close: Stretch | null;
  openAt: number;
  closeAt: number;
}

/** The pair as it is, for a text that did not change. */
export function asOld(text: string, pair: Pair): OldPair {
  const { mark, from, start, end, to } = pair;
  const signs: [string, string] = [text.slice(from, start), text.slice(end, to)];
  return { mark, signs, open: first(pair), close: last(pair), openAt: start, closeAt: end };
}

/** The pairs of a line around the cursor that are none before the next letter is there. */
export function waitingPairs(line: string, at: number, cursor: number): Pair[] {
  const shift = at + (readLineStart(line)?.length ?? 0);
  if (cursor < shift) return [];
  const text = line.slice(shift - at);
  const now = pairsOf(text);
  return pairsWithLetter(text, cursor - shift)
    .filter((pair) => pair.start <= cursor - shift && cursor - shift <= pair.end)
    .filter((pair) => !now.some((one) => isSame(text, one, pair)))
    .map((pair) => by(pair, shift));
}

export interface Settled {
  text: string;
  cursor: number | null;
  /** Where the given places of the text are now, such as the ends of a selection. */
  places: number[];
  /** The pairs with text that is still being written, see readLine. */
  held: Pair[];
}

function lineOf(text: string, place: number): Stretch & { text: string } {
  const from = place === 0 ? 0 : text.lastIndexOf("\n", place - 1) + 1;
  const end = text.indexOf("\n", place);
  const to = end === -1 ? text.length : end;
  return { from, to, text: text.slice(from, to) };
}

/** The signs that count in the line of a place, now and as soon as the next letter is at the cursor. */
function readAt(text: string, place: number, cursor: number | null): { now: Pair[]; next: Pair[] } {
  const line = lineOf(text, place);
  const shift = line.from + (readLineStart(line.text)?.length ?? 0);
  const rest = text.slice(shift, line.to);
  const isHere = cursor !== null && cursor >= shift && cursor <= line.to;
  return {
    now: pairsOf(rest).map((pair) => by(pair, shift)),
    next: isHere ? pairsWithLetter(rest, cursor - shift).map((pair) => by(pair, shift)) : [],
  };
}

/** Whether a pair gives its format now, or as soon as something is written at the cursor. */
function check(text: string, pair: Pair, cursor: number | null): "works" | "held" | "broken" {
  if (text.slice(pair.from, pair.to).includes("\n")) return "broken";
  const { now, next } = readAt(text, pair.from, cursor);
  if (now.some((one) => isSame(text, one, pair))) return "works";
  const isInside = cursor !== null && cursor >= pair.start && cursor <= pair.end;
  return isInside && next.some((one) => isSame(text, one, pair)) ? "held" : "broken";
}

/**
 * Makes a text right again after a change. `old` are the pairs of signs that were hidden before,
 * and `starts` the hidden signs at the start of lines. Where a sign is alone now, or two of them
 * give no format any more, they are written again so that the text keeps its look. Where that
 * cannot be done they go. No other character is lost.
 */
export function settle(
  text: string,
  cursor: number | null,
  old: OldPair[],
  starts: Stretch[] = [],
  places: number[] = [],
): Settled {
  let lonely = starts.filter(({ from }) => !isBlank(text.slice(lineOf(text, from).from, from)));
  old = old.toSorted(byPlace);
  for (;;) {
    const whole = old.map(asPair);
    const states = whole.map((pair) => (pair ? check(text, pair, cursor) : "broken"));
    if (lonely.length === 0 && !states.includes("broken")) {
      return { text, cursor, places, held: whole.flatMap((pair, index) => (states[index] === "held" ? pair! : [])) };
    }
    const signs = old.flatMap(({ open, close }) => [open, close]);
    const isTyped = (sign: Stretch) => !signs.some((one) => one && one.from < sign.to && sign.from < one.to);
    // After "**" was typed in the middle of bold text, the first sign belongs to the new one.
    const taken = old.findIndex((pair, index) => {
      if (states[index] !== "broken") return false;
      const { now } = readAt(text, (pair.open ?? pair.close!).from, null);
      const others = now.filter((one) => isTyped(first(one)) || isTyped(last(one)));
      return [pair.open, pair.close].some((sign) => sign && isUsed(sign, others));
    });
    if (taken === -1) return rebuild(text, cursor, places, old, lonely);
    const { mark, open, close } = old[taken]!;
    const { now } = readAt(text, (open ?? close!).from, null);
    old = old.filter((_, index) => index !== taken);
    // The first star of "***" ends italic text and the second one bold text. The third one makes it right.
    const users = now.filter((one) => [open, close].some((sign) => sign && isUsed(sign, [one])));
    if (!users.some((one) => one.mark === mark)) continue;
    for (const sign of [close, open]) {
      if (!sign || isUsed(sign, now)) continue;
      const move = (place: number) => (place <= sign.from ? place : Math.max(sign.from, place - (sign.to - sign.from)));
      const moved = <T extends Stretch | null>(stretch: T): T =>
        stretch && { ...stretch, from: move(stretch.from), to: move(stretch.to) };
      text = text.slice(0, sign.from) + text.slice(sign.to);
      cursor = cursor === null ? null : move(cursor);
      places = places.map(move);
      lonely = lonely.map(moved);
      old = old.map((pair) => ({
        ...pair,
        open: moved(pair.open),
        close: moved(pair.close),
        openAt: move(pair.openAt),
        closeAt: move(pair.closeAt),
      }));
    }
  }
}

/** The pairs of a text that is put in another one. They keep their formats there. */
export function pairsIn(text: string): Pair[] {
  const found: Pair[] = [];
  for (let at = 0; at <= text.length; ) {
    found.push(...readAt(text, at, null).now);
    at = lineOf(text, at).to + 1;
  }
  return found;
}

/** The outer ones come first. */
function byPlace(a: OldPair, b: OldPair): number {
  return (a.open?.from ?? a.openAt) - (b.open?.from ?? b.openAt) || (b.close?.to ?? b.closeAt) - (a.close?.to ?? a.closeAt);
}

function asPair({ mark, open, close }: OldPair): Pair | null {
  return open && close && { mark, from: open.from, start: open.to, end: close.from, to: close.to };
}

function isUsed(sign: Stretch, pairs: Pair[]): boolean {
  return pairs.some((pair) => [first(pair), last(pair)].some(({ from, to }) => from < sign.to && sign.from < to));
}

/** Formatted text without its signs. */
interface Part extends Stretch {
  mark: Mark;
  signs: [string, string];
  /** Whether the next letter gets the format. */
  hasCursor: boolean;
  /** The other ways to write the signs, for when this one gives no format. */
  others: (Stretch & { signs: [string, string] })[];
}

const isBlank = (text: string) => !text.trim();

/** Takes out all of the signs, and writes them again around what they are for. */
function rebuild(
  text: string,
  place: number | null,
  places: number[],
  old: OldPair[],
  lonely: Stretch[],
): Settled {
  const signs = [...lonely, ...old.flatMap(({ open, close }) => [open, close].filter((sign) => sign !== null))];
  signs.sort((a, b) => a.from - b.from);
  const without = (place: number) =>
    signs.reduce((rest, { from, to }) => rest - Math.max(0, Math.min(place, to) - from), place);
  let bare = "";
  let read = 0;
  for (const { from, to } of signs) {
    bare += text.slice(read, from);
    read = to;
  }
  bare += text.slice(read);
  const cursor = place === null ? null : without(place);

  let parts: Part[] = [];
  for (const { mark, signs, open, close, openAt, closeAt } of old) {
    const [start, end] = [open?.to ?? openAt, close?.from ?? closeAt];
    const [from, to] = [without(start), without(end)];
    const isInside = place !== null && start <= place && place <= end;
    const lines = linesIn(bare, from, to);
    // What is left of a format whose start was deleted ends here.
    if (lines.length === 0 && isInside && open) lines.push({ from: cursor!, to: cursor! });
    for (const line of lines) {
      const hasCursor = isInside && line.from <= cursor! && cursor! <= line.to;
      parts.push({ ...line, mark, signs, hasCursor, others: [] });
    }
  }
  parts = nested(joined(parts)).map((part) => ({ ...part, others: otherWays(bare, part) }));

  for (;;) {
    const written = write(bare, parts, cursor, places.map(without));
    const wrong = parts.filter((part, index) => {
      const state = check(written.text, written.pairs[index]!, written.cursor);
      return state === "broken" || (state === "held" && part.from < part.to);
    });
    if (wrong.length === 0) {
      return { ...written, held: written.pairs.filter((_, index) => parts[index]!.from === parts[index]!.to) };
    }
    parts = parts.flatMap((part) => {
      if (!wrong.includes(part)) return part;
      const [next, ...others] = part.others;
      return next ? { ...part, ...next, others } : [];
    });
  }
}

/** The text in each line, without the spaces around it and the signs at the start of the line. */
function linesIn(text: string, from: number, to: number): Stretch[] {
  const lines: Stretch[] = [];
  for (let at = from; at < to; ) {
    const line = lineOf(text, at);
    let start = Math.max(at, line.from + (readLineStart(line.text)?.length ?? 0));
    let end = Math.min(to, line.to);
    while (start < end && /\s/.test(text[start]!)) start++;
    while (start < end && /\s/.test(text[end - 1]!)) end--;
    if (start < end && !isDivider(line.text)) lines.push({ from: start, to: end });
    at = line.to + 1;
  }
  return lines;
}

/** The signs of two bold parts right beside each other would be read as four stars. */
function joined(parts: Part[]): Part[] {
  const all: Part[] = [];
  const isText = ({ from, to }: Part) => from < to;
  for (const part of parts) {
    const beside = all.find(
      (one) => one.mark === part.mark && (isText(one) || isText(part)) && one.from <= part.to && part.from <= one.to,
    );
    if (!beside) {
      all.push(part);
      continue;
    }
    beside.from = Math.min(beside.from, part.from);
    beside.to = Math.max(beside.to, part.to);
    beside.hasCursor ||= part.hasCursor;
  }
  return all;
}

/** Signs cannot cross. Of two parts that do, the second one is written as two. */
function nested(parts: Part[]): Part[] {
  const all = parts.toSorted((a, b) => a.from - b.from || b.to - a.to);
  for (let index = 1; index < all.length; index++) {
    const part = all[index]!;
    const outer = all.slice(0, index).find(({ from, to }) => from < part.from && part.from < to && to < part.to);
    if (!outer) continue;
    all.splice(index, 1, { ...part, to: outer.to }, { ...part, from: outer.to });
    all.sort((a, b) => a.from - b.from || b.to - a.to);
    index = 0;
  }
  return all;
}

/** Italic can also have the sign "_", and single stars work only around whole words. */
function otherWays(text: string, { mark, signs, from, to }: Part): Part["others"] {
  if (from === to) return [];
  const line = lineOf(text, from);
  const words = toWords(line.text, { from: from - line.from, to: to - line.from });
  const whole = { from: words.from + line.from, to: words.to + line.from };
  if (mark !== "italic") return [{ ...whole, signs }];
  const sign = signs[0] === "_" ? "*" : "_";
  return [{ from, to, signs: [sign, sign] }, { ...whole, signs }, { ...whole, signs: [sign, sign] }];
}

/** Writes the signs of all parts. Of two around the same text, the one that comes first is the outer one. */
function write(
  text: string,
  parts: Part[],
  cursor: number | null,
  places: number[],
): { text: string; pairs: Pair[]; cursor: number | null; places: number[] } {
  const pairs = parts.map(({ mark }): Pair => ({ mark, from: 0, start: 0, end: 0, to: 0 }));
  let written = "";
  let place: number | null = null;
  const moved = places.slice();
  const add = (sign: string) => (written += sign).length;
  const tokens: { at: number; order: number; depth: number; put: () => void }[] = [];
  parts.forEach(({ from, to, signs, hasCursor }, index) => {
    const pair = pairs[index]!;
    const depth = index - (to - from) * parts.length;
    const isEmpty = from === to;
    tokens.push({
      at: from,
      // Around the cursor, what the next letter is in opens before it and closes behind it.
      order: isEmpty ? 2 : hasCursor && from === cursor ? 1 : 6,
      depth,
      put: () => ([pair.from, pair.start] = [written.length, add(signs[0])]),
    });
    tokens.push({
      at: to,
      order: isEmpty ? 4 : hasCursor && to === cursor ? 5 : 0,
      depth: -depth,
      put: () => ([pair.end, pair.to] = [written.length, add(signs[1])]),
    });
  });
  if (cursor !== null) tokens.push({ at: cursor, order: 3, depth: 0, put: () => (place = written.length) });
  places.forEach((at, index) => tokens.push({ at, order: 3, depth: 0, put: () => (moved[index] = written.length) }));
  tokens.sort((a, b) => a.at - b.at || a.order - b.order || a.depth - b.depth);
  let read = 0;
  for (const { at, put } of tokens) {
    written += text.slice(read, at);
    read = at;
    put();
  }
  return { text: written + text.slice(read), pairs, cursor: place, places: moved };
}
