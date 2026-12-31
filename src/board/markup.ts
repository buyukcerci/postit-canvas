/**
 * Reads the signs for formatted text in a note: headings, bold, italic,
 * strikethrough, lists and checklists. The text itself is never changed, and
 * whatever is not one of the six stays as it was typed.
 */

/** A longer text is shown as it was typed, open and closed. Reading its signs would take too long after each key. */
export const MAX_FORMATTED = 20_000;

export type Mark = "bold" | "italic" | "strike";

/** Plain text, or a stretch of text with a mark. */
export type Span = string | { mark: Mark; content: Span[] };

export interface Item {
  /** The spaces before the sign. They are shown too. */
  indent: string;
  /** null in a plain list. */
  checked: boolean | null;
  /** Where the character between the brackets of a checklist item is in the text of the note. */
  box: number;
  content: Span[];
}

export type Block =
  | { kind: "text"; content: Span[] }
  | { kind: "heading"; level: 1 | 2 | 3; content: Span[] }
  | { kind: "list"; items: Item[] };

export type LineStart =
  | { kind: "heading"; level: 1 | 2 | 3; indent: ""; length: number }
  | {
      kind: "list" | "check";
      indent: string;
      sign: string;
      checked: boolean;
      box: number;
      length: number;
    };

const HEADING = /^(#{1,3})[ \t]/;
const ITEM = /^([ \t]*)([-*])[ \t](?:\[([ xX])\](?:[ \t]|(?=\r?$)))?/;
/** A line of single signs only separates. The app draws no line for it, but it is no list either. */
const DIVIDER = /^[ \t]*([-*])(?:[ \t]+\1){2,}\s*$/;

/** The signs at the start of a line that make it a heading or an item. `length` includes the space after them. */
export function readLineStart(line: string): LineStart | null {
  const heading = HEADING.exec(line);
  if (heading) {
    const level = heading[1]!.length as 1 | 2 | 3;
    return { kind: "heading", level, indent: "", length: heading[0].length };
  }
  const item = ITEM.exec(line);
  if (!item || isDivider(line)) return null;
  const [{ length }, indent, sign, box] = item;
  return {
    kind: box === undefined ? "list" : "check",
    indent: indent!,
    sign: sign!,
    checked: box === "x" || box === "X",
    box: indent!.length + 3,
    length,
  };
}

export function isDivider(line: string): boolean {
  return DIVIDER.test(line);
}

/** Two signs that belong together: one is at `from` to `start`, the other one at `end` to `to`. */
export interface Pair {
  mark: Mark;
  from: number;
  start: number;
  end: number;
  to: number;
}

/** Web addresses, Windows paths, HTML tags and the links and pictures of Markdown. Signs in them are none. */
const LITERAL =
  /(?:https?:\/\/|www\.)\S*[^\s*_~.,;:!?)]|\b[a-z]:\\\S*[^\s*~.,;:!?)]|<[a-z/!][^<>]*>|!?\[[^[\]]*\]\([^()\s]*\)/giu;
const RUN = /\*+|_+|~+/g;
const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;
const DIGIT = /\p{N}/u;

export function isWordChar(char: string): boolean {
  return WORD_CHAR.test(char);
}

/** Whether there is a letter, a number or an emoji. Without one there is nothing that single signs could stand around. */
export function hasWord(text: string): boolean {
  return /[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(text);
}

/** The whole character that ends at a place, also when it is one of the long ones such as an emoji. */
export function charBefore(text: string, at: number): string {
  const isLong = at > 1 && /[\udc00-\udfff]/.test(text[at - 1]!) && /[\ud800-\udbff]/.test(text[at - 2]!);
  return text.slice(isLong ? at - 2 : Math.max(0, at - 1), at);
}

export function charAfter(text: string, at: number): string {
  const code = text.codePointAt(at);
  return code === undefined ? "" : String.fromCodePoint(code);
}

export function readLiterals(line: string): { from: number; to: number }[] {
  return Array.from(line.matchAll(LITERAL), ({ 0: found, index }) => ({
    from: index,
    to: index + found.length,
  }));
}

interface Opener {
  char: string;
  size: number;
  /** Where the text after the signs begins. */
  start: number;
  /** The character before the signs. */
  before: string;
}

const WORD_START =
  /[*_~]|[\p{Ps}\p{Pi}"']*(?:(?:\.{3,}|…|#+|\p{Sc})\s*[\p{Ps}\p{Pi}"']*|[%@§](?=[*_~]*[\p{L}\p{N}])|[+\-−](?=[*_~]*\p{N}))?[*_~]*[\p{L}\p{N}\p{Extended_Pictographic}\p{Regional_Indicator}]/uy;
/** A word such as #tag or €5. */
const SYMBOL_START = /[\p{Ps}\p{Pi}"']*[#\p{Sc}]/uy;
/** A word such as %50, @name or -3. */
const SIGN_START = /[\p{Ps}\p{Pi}"']*(?:[%@§][\p{L}\p{N}]|[+\-−]\p{N})/uy;
/** A sign from any of these words, and the first character of the word. */
const SIGN_AND_CHAR = /^(?:[#%@§\p{Sc}][\p{L}\p{N}]|[+\-−]\p{N})$/u;

/**
 * A single star is a sign only around whole words: no letter or number is right before the
 * first one or right after the second one, and a word starts right after the first one, or
 * a quote or bracket with a word in it. Before the word there may be "...", # or the sign of
 * a currency, and right before it %, @ or §, or a plus or minus when it is a number. So 5*3*2,
 * en*boy, *.jpg;*.png and *-old stay as they are.
 */
function startsWord(line: string, at: number): boolean {
  WORD_START.lastIndex = at;
  return WORD_START.test(line);
}

/** In *#a*#b the second star belongs to the second word, as in *a*b. */
function areTwoStarts(line: string, first: number, second: number): boolean {
  const has = (start: RegExp, at: number) => {
    start.lastIndex = at;
    return start.test(line);
  };
  if (has(SYMBOL_START, first)) return has(SYMBOL_START, second);
  return has(SIGN_START, first) && (has(SYMBOL_START, second) || has(SIGN_START, second));
}

/** The place of the sign that belongs to the word at `from`, such as %, or `from` without one. */
export function withSign(line: string, from: number): number {
  const at = from - 1;
  // In 3-5 and a@b the sign is between two words.
  const isSign = at >= 0 && SIGN_AND_CHAR.test(line[at] + charAfter(line, from)) && !isWordChar(charBefore(line, at));
  return isSign ? at : from;
}

/** How many of the signs in an opening and a closing run belong together. "**" and "*" do not. */
function shared(open: number, close: number): number {
  if (open >= 2 && close >= 2) return 2;
  return open === 2 || close === 2 ? 0 : 1;
}

/**
 * Finds the signs of bold, italic and strikethrough in a line without its start.
 * Pairs lie side by side or inside of each other, and never in one of the same mark.
 */
export function readPairs(line: string): Pair[] {
  const pairs: Pair[] = [];
  if (!/[*_~]/.test(line)) return pairs;

  const literals = readLiterals(line);
  let literal = 0;
  const openers: Opener[] = [];
  // How many openers there are of each kind, so that a sign without a partner costs no search.
  const counts = new Map<string, number>();
  const count = ({ char, size }: Opener, step: number) =>
    counts.set(char + size, (counts.get(char + size) ?? 0) + step);
  const findOpener = (char: string, size: number): number => {
    const has = [1, 2, 3].some((open) => shared(open, size) > 0 && counts.get(char + open));
    if (!has) return -1;
    return openers.findLastIndex((opener) => opener.char === char && shared(opener.size, size) > 0);
  };
  const dropFrom = (index: number) => {
    for (const opener of openers.splice(index)) count(opener, -1);
  };
  const lastOf: Record<Mark, number> = { bold: -1, italic: -1, strike: -1 };
  let read = 0;
  let lastText = -1;
  let lastWord = -1;

  for (const { 0: run, index: from } of line.matchAll(RUN)) {
    const to = from + run.length;
    while (literals[literal] && literals[literal]!.to <= from) literal++;
    if (literals[literal] && literals[literal]!.from < to) continue;
    const char = run[0]!;
    const fits = char === "*" ? run.length <= 3 : run.length === (char === "_" ? 1 : 2);
    if (!fits) continue;
    const before = charBefore(line, from);
    const after = charAfter(line, to);
    // 2**3**4 is a power, not formatted text.
    if (char === "*" && DIGIT.test(before) && DIGIT.test(after)) continue;

    const between = line.slice(read, from);
    if (/[^\s*_~]/.test(between)) lastText = from - 1;
    if (hasWord(between)) lastWord = from - 1;
    read = to;

    // snake_case_name has no italic part.
    const canClose = /\S/.test(before) && !(char === "_" && isWordChar(after));
    const canOpen = /\S/.test(after) && !(char === "_" && isWordChar(before));

    let at = from;
    while (canClose && at < to) {
      const size = to - at;
      const index = findOpener(char, size);
      const opener = openers[index];
      if (!opener) break;
      const signs = shared(opener.size, size);
      // Single signs without a word between them are faces such as *_* and ^_^.
      if ((signs === 1 ? lastWord : lastText) < opener.start) break;
      if (char === "*" && signs === 1) {
        // Beside the star may be another one, which is no letter.
        if (size === 1 && isWordChar(after)) break;
        if (!startsWord(line, opener.start)) break;
        if (size === 1 && areTwoStarts(line, opener.start, to)) break;
      }
      const mark = char === "~" ? "strike" : signs === 2 ? "bold" : "italic";
      if (lastOf[mark] >= opener.start) {
        dropFrom(index);
        break;
      }
      dropFrom(index + 1);
      count(opener, -1);
      pairs.push({ mark, from: opener.start - signs, start: opener.start, end: at, to: at + signs });
      lastOf[mark] = opener.start - signs;
      opener.start -= signs;
      opener.size -= signs;
      const isInWord = char === "*" && opener.size === 1 && isWordChar(opener.before);
      if (opener.size === 0 || isInWord) openers.pop();
      else count(opener, 1);
      at += signs;
    }
    const isSingle = char === "*" && to - at === 1;
    const isWrong = isSingle && ((at === from && isWordChar(before)) || !startsWord(line, to));
    if (canOpen && at < to && !isWrong) {
      const opener = { char, size: to - at, start: to, before: at === from ? before : char };
      openers.push(opener);
      count(opener, 1);
    }
  }
  return pairs.sort((a, b) => a.from - b.from);
}

function readSpans(line: string): Span[] {
  const pairs = readPairs(line);
  let next = 0;
  const read = (from: number, to: number): Span[] => {
    const spans: Span[] = [];
    let at = from;
    while (next < pairs.length && pairs[next]!.from < to) {
      const pair = pairs[next++]!;
      if (pair.from > at) spans.push(line.slice(at, pair.from));
      spans.push({ mark: pair.mark, content: read(pair.start, pair.end) });
      at = pair.to;
    }
    if (at < to) spans.push(line.slice(at, to));
    return spans;
  };
  return read(0, line.length);
}

function append(content: Span[], spans: Span[]): void {
  for (const span of spans) {
    const last = content.at(-1);
    if (typeof span === "string" && typeof last === "string") content[content.length - 1] = last + span;
    else content.push(span);
  }
}

/** Lines of dashes and stars are used to separate, and a sign without text is not finished. */
export function hasText(kind: LineStart["kind"], rest: string): boolean {
  return kind === "check" || (kind === "list" ? /[^\s*-]/ : /\S/).test(rest);
}

export function readBody(body: string): Block[] {
  if (!/[#*_~-]/.test(body)) return [{ kind: "text", content: [body] }];

  const blocks: Block[] = [];
  let offset = 0;
  for (const line of body.split("\n")) {
    const start = readLineStart(line);
    const rest = start ? line.slice(start.length) : line;
    const last = blocks.at(-1);
    if (!start || !hasText(start.kind, rest)) {
      // Text goes on in the same block, so that a note without signs is one piece of text.
      if (last?.kind === "text") append(last.content, ["\n", ...readSpans(line)]);
      else blocks.push({ kind: "text", content: readSpans(line) });
    } else {
      // The browser shows no line after the last line break of a block, so every line has one.
      if (last?.kind === "text") append(last.content, ["\n"]);
      const content = readSpans(rest);
      if (start.kind === "heading") {
        blocks.push({ kind: "heading", level: start.level, content });
      } else {
        const item: Item = {
          indent: start.indent,
          checked: start.kind === "check" ? start.checked : null,
          box: offset + start.box,
          content,
        };
        if (last?.kind === "list") last.items.push(item);
        else blocks.push({ kind: "list", items: [item] });
      }
    }
    offset += line.length + 1;
  }
  return blocks;
}

/** Ticks or unticks a checklist item. Only the one character between its brackets changes. */
export function toggleBox(body: string, box: number): string {
  if (!/^\[[ xX]\]$/.test(body.slice(box - 1, box + 2))) return body;
  return body.slice(0, box) + (body[box] === " " ? "x" : " ") + body.slice(box + 1);
}

const known = new Map<string, { body: string; blocks: Block[] }>();

/**
 * The same as readBody, but it remembers the last text of each note. Notes come and
 * go on the page while the canvas moves, and none of that reads their text again.
 */
export function readNote(id: string, body: string): Block[] {
  const last = known.get(id);
  if (last?.body === body) return last.blocks;
  const blocks = readBody(body);
  known.set(id, { body, blocks });
  return blocks;
}
