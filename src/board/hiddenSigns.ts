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

/** A longer line shows its signs, because it would be read again after each key. */
export const MAX_LINE = 20_000;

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

/** The last lines that were read. */
const read: { text: string; pairs: Pair[] }[] = [];
function pairsOf(text: string): Pair[] {
  const known = read.find((one) => one.text === text);
  if (known) return known.pairs;
  const pairs = text.length > MAX_LINE ? [] : readPairs(text);
  read.unshift({ text, pairs });
  if (read.length > 50) read.pop();
  return pairs;
}

const first = ({ from, start }: Pair): Stretch => ({ from, to: start });
const last = ({ end, to }: Pair): Stretch => ({ from: end, to });

/** The same for two pairs of a text when their signs are in the same runs, such as the first and the last two stars of "***". */
function keyOf(text: string, { mark, from, end }: Pair): string {
  const runStart = (at: number) => {
    const sign = text[at];
    while (at > 0 && text[at - 1] === sign) at--;
    return at;
  };
  return `${mark} ${runStart(from)} ${runStart(end)}`;
}

const keysOf = (text: string, pairs: Pair[]) => new Set(pairs.map((pair) => keyOf(text, pair)));

/**
 * Reads a line that begins at `at`. `cursor` is null when the cursor is somewhere else. The
 * `held` pairs are signs around text that is still being written, such as "**bold **" with the
 * cursor behind the space, or with nothing in them yet. They count only while the cursor is there.
 */
export function readLine(line: string, at: number, cursor: number | null, held: Pair[] = []): LineLook {
  if (line.length > MAX_LINE) return { start: null, content: at, pairs: [] };
  const found = readLineStart(line);
  const start = found && (cursor !== null || hasText(found.kind, line.slice(found.length))) ? found : null;
  const content = start?.length ?? 0;
  const text = line.slice(content);
  const shift = at + content;
  let pairs = pairsOf(text);
  const mine = held.filter(({ from, to }) => from >= shift && to <= at + line.length).map((pair) => by(pair, -shift));
  if (mine.length > 0) {
    const place = cursor === null ? -1 : cursor - shift;
    if (place >= 0) {
      const wanted = keysOf(text, [...mine, ...pairs]);
      pairs = pairsWithLetter(text, place).filter((pair) => wanted.has(keyOf(text, pair)));
    }
    const found = keysOf(text, pairs);
    const missing = mine.filter((pair) => !found.has(keyOf(text, pair)));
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
  if (line.length > MAX_LINE) return [];
  const shift = at + (readLineStart(line)?.length ?? 0);
  if (cursor < shift) return [];
  const text = line.slice(shift - at);
  const now = keysOf(text, pairsOf(text));
  return pairsWithLetter(text, cursor - shift)
    .filter((pair) => pair.start <= cursor - shift && cursor - shift <= pair.end)
    .filter((pair) => !now.has(keyOf(text, pair)))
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

type Check = "works" | "held" | "broken";

/** Reads each line of a text only once, for as many pairs as there are in it. */
function reader(text: string, cursor: number | null) {
  let line = { from: 0, to: -1, isLong: false, pairs: [] as Pair[], now: new Set<string>(), next: new Set<string>() };
  const read = (place: number) => {
    if (place >= line.from && place <= line.to) return line;
    const { from, to, text: all } = lineOf(text, place);
    const isLong = all.length > MAX_LINE;
    const shift = isLong ? from : from + (readLineStart(all)?.length ?? 0);
    const rest = text.slice(shift, to);
    const pairs = pairsOf(rest).map((pair) => by(pair, shift));
    const isHere = !isLong && cursor !== null && cursor >= shift && cursor <= to;
    const next = isHere ? pairsWithLetter(rest, cursor - shift).map((pair) => by(pair, shift)) : [];
    line = { from, to, isLong, pairs, now: keysOf(text, pairs), next: keysOf(text, next) };
    return line;
  };
  return {
    pairsAt: (place: number) => read(place).pairs,
    endAt: (place: number) => read(place).to,
    /** Whether a pair gives its format now, or as soon as something is written at the cursor. */
    check(pair: Pair): Check {
      const { to, isLong, now, next } = read(pair.from);
      if (pair.to > to) return "broken";
      if (isLong) return pair.start < pair.end ? "works" : "broken";
      const key = keyOf(text, pair);
      if (now.has(key)) return "works";
      const isInside = cursor !== null && cursor >= pair.start && cursor <= pair.end;
      return isInside && next.has(key) ? "held" : "broken";
    },
  };
}

/**
 * How often a text is read again to find what is right. One sign can put the next pair wrong, that
 * one the next, and so on through thousands of them. No text that somebody writes gets near this.
 */
const roundsFor = (text: string) => Math.max(20, 1_000_000 / text.length);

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
  for (let rounds = roundsFor(text); ; rounds--) {
    const whole = old.map(asPair);
    const line = reader(text, cursor);
    const states = whole.map((pair) => (pair ? line.check(pair) : "broken"));
    const { gone, left } = takenPairs(old, states, line);
    const stays = (_: unknown, index: number) => !gone.has(index);
    old = old.filter(stays);
    if (left.length === 0) {
      if (lonely.length > 0 || states.filter(stays).includes("broken")) return rebuild(text, cursor, places, old, lonely);
      const held = whole.flatMap((pair, index) => (stays(pair, index) && states[index] === "held" ? pair! : []));
      return { text, cursor, places, held };
    }
    if (rounds <= 0) return rebuild(text, cursor, places, old, [...lonely, ...left]);
    for (const sign of left) {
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

const placesOf = ({ from, to }: Stretch) => Array.from({ length: to - from }, (_, index) => from + index);

/**
 * After "**" was typed in the middle of bold text, the first sign belongs to the new one. Then the
 * other sign of the old pair may belong to a new one as well, and so on up to the end of the line.
 * `gone` are the old pairs that have lost their signs in this way, from the first one on. It ends
 * where a sign stays behind that nothing uses. That one is in `left`, and without it the text has
 * to be read again. The line is read only once, because it can have thousands of pairs.
 */
function takenPairs(old: OldPair[], states: Check[], { pairsAt, endAt }: ReturnType<typeof reader>) {
  const signsOf = ({ open, close }: OldPair) => [close, open].filter((sign) => sign !== null);
  /** The signs in the line of the first one. */
  const signsInLine = (pair: OldPair) => {
    const end = endAt((pair.open ?? pair.close!).from);
    return signsOf(pair).filter(({ to }) => to <= end);
  };
  // What is at each place: how many old signs, which pair has a sign there now, and the broken pairs that had one.
  const known = new Map<number, number>();
  const users = new Map<number, Pair>();
  const broken = new Map<number, number[]>();
  let line: Pair[] | null = null;
  old.forEach((pair, index) => {
    for (const at of signsOf(pair).flatMap(placesOf)) known.set(at, (known.get(at) ?? 0) + 1);
    if (states[index] !== "broken") return;
    for (const at of signsInLine(pair).flatMap(placesOf)) broken.set(at, [...(broken.get(at) ?? []), index]);
    const now = pairsAt((pair.open ?? pair.close!).from);
    if (now === line) return;
    line = now;
    for (const one of now) for (const at of [first(one), last(one)].flatMap(placesOf)) users.set(at, one);
  });

  const isTaken = new Uint8Array(old.length);
  let next = old.length;
  /** A pair with a sign that was in no old one takes the signs from those that had them. */
  const take = (one: Pair) => {
    const signs = [first(one), last(one)].map(placesOf);
    if (!signs.some((places) => places.every((at) => !known.get(at)))) return;
    for (const index of signs.flat().flatMap((at) => broken.get(at) ?? [])) {
      if (isTaken[index]) continue;
      isTaken[index] = 1;
      next = Math.min(next, index);
    }
  };
  for (const one of new Set(users.values())) take(one);

  const gone = new Set<number>();
  while (next < old.length) {
    const index = next++;
    if (!isTaken[index] || gone.has(index)) continue;
    const pair = old[index]!;
    gone.add(index);
    const used = signsInLine(pair).filter((sign) => placesOf(sign).some((at) => users.has(at)));
    // The first star of "***" ends italic text and the second one bold text. The third one makes it right.
    if (used.flatMap(placesOf).some((at) => users.get(at)?.mark === pair.mark)) {
      const left = signsOf(pair).filter((sign) => !used.includes(sign));
      if (left.length > 0) return { gone, left };
    }
    for (const at of signsOf(pair).flatMap(placesOf)) {
      known.set(at, known.get(at)! - 1);
      const user = users.get(at);
      if (user) take(user);
    }
  }
  return { gone, left: [] };
}

/** The pairs of a text that is put in another one. They keep their formats there. */
export function pairsIn(text: string): Pair[] {
  const found: Pair[] = [];
  const { pairsAt } = reader(text, null);
  for (let at = 0; at <= text.length; ) {
    found.push(...pairsAt(at));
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

/** Formatted text without its signs. */
interface Part extends Stretch {
  mark: Mark;
  signs: [string, string];
  /** Whether the next letter gets the format. */
  hasCursor: boolean;
  /** The other ways to write the signs, once this one has given no format. */
  others: (Stretch & { signs: [string, string] })[] | null;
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
  let bare = "";
  let read = 0;
  // How long the text is up to each sign.
  const lengths: number[] = [];
  for (const { from, to } of signs) {
    bare += text.slice(read, from);
    lengths.push(bare.length);
    read = to;
  }
  bare += text.slice(read);
  const without = (place: number) => {
    let [low, high] = [0, signs.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (signs[middle]!.from < place) low = middle + 1;
      else high = middle;
    }
    return low === 0 ? place : lengths[low - 1]! + Math.max(0, place - signs[low - 1]!.to);
  };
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
      parts.push({ ...line, mark, signs, hasCursor, others: null });
    }
  }
  const byLine = new Map<number, Part[]>();
  let line: Stretch = { from: 0, to: -1 };
  for (const part of parts) {
    if (part.from < line.from || part.from > line.to) line = lineOf(bare, part.from);
    const beside = byLine.get(line.from);
    if (beside) beside.push(part);
    else byLine.set(line.from, [part]);
  }
  parts = [...byLine].sort(([a], [b]) => a - b).flatMap(([, parts]) => nested(joined(parts)));

  for (let rounds = roundsFor(bare); ; rounds--) {
    const written = write(bare, parts, cursor, places.map(without));
    const { check } = reader(written.text, written.cursor);
    const wrong = parts.filter((part, index) => {
      const state = check(written.pairs[index]!);
      return state === "broken" || (state === "held" && part.from < part.to);
    });
    if (wrong.length === 0) {
      return { ...written, held: written.pairs.filter((_, index) => parts[index]!.from === parts[index]!.to) };
    }
    const isWrong = new Set(wrong);
    if (rounds <= 0) {
      // The formats before the first wrong one of a line are kept, if that is soon right.
      const lineAt = ({ from }: Part) => (from === 0 ? 0 : bare.lastIndexOf("\n", from - 1) + 1);
      const wrongFrom = new Map(wrong.toReversed().map((part) => [lineAt(part), part.from]));
      parts = parts.filter((part) => rounds > -10 && part.from < (wrongFrom.get(lineAt(part)) ?? Infinity));
      continue;
    }
    parts = parts.flatMap((part) => {
      if (!isWrong.has(part)) return part;
      const [next, ...others] = part.others ?? otherWays(bare, part);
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
  const compare = (a: Part, b: Part) => a.from - b.from || b.to - a.to;
  const all = parts.toSorted(compare);
  const insert = (part: Part, index: number) => {
    while (index < all.length && compare(all[index]!, part) < 0) index++;
    all.splice(index, 0, part);
  };
  /** The parts around the place that is looked at, the outer ones first. None of them cross. */
  const around: Part[] = [];
  for (let index = 0; index < all.length; ) {
    const part = all[index]!;
    while (around.length > 0 && around.at(-1)!.to <= part.from) around.pop();
    const outer = around.find(({ from, to }) => from < part.from && to < part.to);
    if (outer) {
      all.splice(index, 1);
      insert({ ...part, from: outer.to }, index);
      insert({ ...part, to: outer.to }, index);
    } else {
      around.push(part);
      index++;
    }
  }
  return all;
}

/** Italic can also have the sign "_", and single stars work only around whole words. */
function otherWays(text: string, { mark, signs, from, to }: Part): NonNullable<Part["others"]> {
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
