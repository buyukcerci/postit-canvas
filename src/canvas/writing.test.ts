import { EditorState, type Transaction } from "@codemirror/state";
import { expect, test } from "vitest";
import { readBody, type Span } from "../board/markup";
import {
  lookAt,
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

/** A text field without a page. "|" is the cursor, and two of them are around a selection. */
function open(marked: string) {
  const [before, ...rest] = marked.split("|");
  const doc = [before, ...rest].join("");
  const anchor = before!.length;
  const head = rest.length > 1 ? anchor + rest[0]!.length : anchor;
  const target = {
    state: EditorState.create({ doc, selection: { anchor, head }, extensions: [writing, EditorState.tabSize.of(8)] }),
    dispatch(tr: Transaction) {
      target.state = tr.state;
    },
  };
  const text = {
    target,
    get raw() {
      return target.state.doc.toString();
    },
    get note() {
      return textOf(target.state);
    },
    /** The text as it is seen, with "§", "•" and "☐" for hidden signs at the start of a line and the cursor in it. */
    get seen() {
      const { doc, selection } = target.state;
      const { from, to } = selection.main;
      let seen = "";
      for (let number = 1; number <= doc.lines; number++) {
        const line = lookAt(target.state, doc.line(number).from);
        if (number > 1) seen += "\n";
        for (let at = line.from; at <= line.to; at++) {
          if (at === from) seen += "|";
          if (at === to && from !== to) seen += "|";
          const isHidden = line.hidden.some((sign) => sign.from <= at && at < sign.to);
          if (at < line.to && !isHidden) seen += doc.sliceString(at, at + 1);
          if (at === line.content - 1 && line.hidden[0]?.from === line.from && line.start) {
            seen += { heading: "§", list: "•", check: line.start.kind === "check" && line.start.checked ? "☑" : "☐" }[line.start.kind];
          }
        }
      }
      return seen;
    },
    get cursor() {
      return target.state.selection.main.head;
    },
    type: (keys: string) => [...keys].forEach((key) => typeText(target, key)),
    paste: (text: string) => target.dispatch(target.state.update(target.state.replaceSelection(text), { userEvent: "input.paste" })),
    click: (anchor: number, head = anchor) =>
      target.dispatch(target.state.update({ selection: { anchor, head }, userEvent: "select.pointer" })),
    doubleClick: (place: number) => showSigns(target, place),
    keys: (...keys: string[]) => keys.forEach((key) => commands[key]!(target)),
  };
  return text;
}
type Text = ReturnType<typeof open>;

const commands: Record<string, (target: Text["target"]) => unknown> = {
  Enter: pressEnter,
  Backspace: pressBackspace(),
  Delete: pressDelete(),
  "Ctrl+Backspace": pressBackspace("word"),
  "Ctrl+Delete": pressDelete("word"),
  Left: pressArrow(-1, "character", false),
  Right: pressArrow(1, "character", false),
  "Ctrl+Left": pressArrow(-1, "word", false),
  "Ctrl+Right": pressArrow(1, "word", false),
  "Shift+Left": pressArrow(-1, "character", true),
  "Shift+Right": pressArrow(1, "character", true),
  "Ctrl+A": selectAll,
  "Ctrl+B": (target) => pressFormat(target, "bold"),
  "Ctrl+I": (target) => pressFormat(target, "italic"),
  Strike: (target) => pressFormat(target, "strike"),
  List: (target) => pressFormat(target, "list"),
  Checklist: (target) => pressFormat(target, "check"),
  Heading: (target) => pressFormat(target, "heading"),
  "Ctrl+Z": pressUndo,
  "Ctrl+Y": pressRedo,
};

test.each<[string, string, (text: Text) => void, string, string]>([
  ["formatted text has no signs", "a **b** *c* ~~d~~|", () => {}, "a b c d|", "a **b** *c* ~~d~~"],
  ["items and headings have none either", "# a\n- b\n  - [x] c|", () => {}, "§a\n•b\n☑c|", "# a\n- b\n  - [x] c"],
  ["other stars stay", "*.jpg 2**3 ****|", () => {}, "*.jpg 2**3 ****|", "*.jpg 2**3 ****"],
  ["Ctrl+B while writing", "a |", (t) => { t.keys("Ctrl+B"); t.type("b c "); }, "a b c |", "a **b c** "],
  ["Ctrl+B ends it", "a |", (t) => { t.keys("Ctrl+B"); t.type("b "); t.keys("Ctrl+B"); t.type("c"); }, "a b c|", "a **b** c"],
  ["Backspace ends an empty format at the start", "|", (t) => { t.keys("Ctrl+B", "Backspace"); t.type("a"); }, "a|", "a"],
  ["Ctrl+B twice", "a |", (t) => t.keys("Ctrl+B", "Ctrl+B"), "a |", "a "],
  ["an empty format goes with the cursor", "ab |", (t) => t.keys("Ctrl+B", "Left"), "ab| ", "ab "],
  ["Enter goes on with bold", "**ab|**", (t) => { t.keys("Enter"); t.type("c"); }, "ab\nc|", "**ab**\n**c**"],
  ["a second Enter ends it", "**ab|**", (t) => { t.keys("Enter", "Enter"); t.type("c"); }, "ab\n\nc|", "**ab**\n\nc"],
  ["Ctrl+B, a space and Enter", "a|", (t) => { t.type(" "); t.keys("Ctrl+B"); t.type(" "); t.keys("Enter"); t.type("b"); }, "a  \nb|", "a  \nb"],
  ["Enter in the middle", "**one |two**", (t) => t.keys("Enter"), "one \n|two", "**one** \n**two**"],
  ["Enter and Backspace", "**one |two**", (t) => t.keys("Enter", "Backspace"), "one |two", "**one two**"],
  ["one sign is not deleted alone", "a **b**| c", (t) => t.keys("Backspace"), "a | c", "a  c"],
  ["Backspace at the end of bold text", "a **bc**|", (t) => t.keys("Backspace"), "a b|", "a **b**"],
  ["a new letter has the format of the deleted one", "a **b|**", (t) => { t.keys("Backspace"); t.type("c"); }, "a c|", "a **c**"],
  ["Delete before a sign", "a| **bc**", (t) => t.keys("Delete", "Delete"), "a|c", "a**c**"],
  ["Backspace takes the sign of an item first", "a\n- |b", (t) => t.keys("Backspace"), "a\n|b", "a\nb"],
  ["and then the line break", "a\n- |b", (t) => t.keys("Backspace", "Backspace"), "a|b", "ab"],
  ["Delete joins with an item", "a|\n- [ ] b", (t) => t.keys("Delete"), "a|b", "ab"],
  ["a part of bold text keeps its format", "a **b|c** d|e", (t) => t.keys("Delete"), "a b|e", "a **b**e"],
  ["and so does the end of one", "a |b **c|d** e", (t) => t.keys("Delete"), "a |d e", "a **d** e"],
  ["typing over a part of it", "a **b|c** d|e", (t) => t.type("x"), "a bx|e", "a **bx**e"],
  ["a letter right after italic text", "*ab*| c", (t) => t.type("x"), "abx| c", "*abx* c"],
  ["a letter right before it", "a |*b*", (t) => t.type("x"), "a x|b", "a *xb*"],
  ["a space in front of bold text", "a **|b**", (t) => t.type(" "), "a  |b", "a  **b**"],
  ["several lines in a fresh format", "|", (t) => { t.keys("Ctrl+B"); t.paste("a\n- b\n\nc"); }, "a\n•b\n\nc|", "**a**\n- **b**\n\n**c**"],
  ["formatted text in formatted text", "**a |b**", (t) => t.paste("**x**\ny"), "a x\ny|b", "**a x**\n**yb**"],
  ["two bold words come together", "**a**| **b**", (t) => t.keys("Delete"), "a|b", "**ab**"],
  ["a typed sign in the middle ends the bold there", "**ab|cd**", (t) => t.type("**"), "ab|cd", "**ab**cd"],
  ["typed signs turn into a format", "|", (t) => t.type("a **b** c"), "a b c|", "a **b** c"],
  ["typed signs at the end of a hidden format end it", "**ab|** c", (t) => { t.type("**"); t.type("d"); }, "abd| c", "**ab**d c"],
  ["and so does a single one", "*ab|* c", (t) => { t.type("*"); t.type(" d"); }, "ab d| c", "*ab* d c"],
  ["typed bold and italic", "|", (t) => { t.type("- **a *b c***"); t.type(" d"); }, "•a b c d|", "- **a *b c*** d"],
  ["typed bold in italic", "|", (t) => t.type("*a **b** c*"), "a b c|", "*a **b** c*"],
  ["typed items", "|", (t) => t.type("- a"), "•a|", "- a"],
  ["a typed checklist", "|", (t) => t.type("- [ ] a"), "☐a|", "- [ ] a"],
  ["Ctrl+Z shows the typed signs", "|", (t) => { t.type("**b**"); t.keys("Ctrl+Z"); }, "**b**|", "**b**"],
  ["Ctrl+Y hides them again", "|", (t) => { t.type("**b**"); t.keys("Ctrl+Z", "Ctrl+Y"); }, "b|", "**b**"],
  ["Ctrl+Z shows the sign of an item", "|", (t) => { t.type("- "); t.keys("Ctrl+Z"); }, "- |", "- "],
  ["a double click shows the signs", "a **bc** *d*|", (t) => t.doubleClick(5), "a **|bc|** d", "a **bc** *d*"],
  ["a click in it leaves them", "a **bc** *d*|", (t) => { t.doubleClick(5); t.click(5); }, "a **b|c** d", "a **bc** *d*"],
  ["a click elsewhere hides them", "a **bc** *d*|", (t) => { t.doubleClick(5); t.click(1); }, "a| bc d", "a **bc** *d*"],
  ["only the inner signs", "**a *b* c**|", (t) => t.doubleClick(5), "a *|b|* c", "**a *b* c**"],
  ["all signs around the same text", "a ***b***|", (t) => t.doubleClick(5), "a ***|b|***", "a ***b***"],
  ["the sign of a heading", "# a b|", (t) => t.doubleClick(2), "# |a| b", "# a b"],
  ["a word with two looks", "a**b**|", (t) => t.doubleClick(0), "", ""],
])("%s", (_, before, act, seen, note) => {
  const text = open(before);
  act(text);
  if (seen) expect([text.seen, text.note]).toEqual([seen, note]);
});

test("Backspace can delete a shown sign", () => {
  const text = open("a **bc** d|");
  text.doubleClick(5);
  text.click(8);
  text.keys("Backspace");
  expect(text.seen).toBe("a **bc*| d");
});

test.each([
  ["a **|bc|** d", "**bc**"],
  ["a **b|c** d|", "**c** d"],
  ["**|one |two**", "**one** "],
  ["- |a\n- b|", "- a\n- b"],
  ["- |a|b", "a"],
  ["|a **b**|", "a **b**"],
  ["***|a|b***", "***a***"],
])("what is copied from %j has its signs", (marked, copied) => {
  const { target } = open(marked);
  expect(markedText(target.state)).toBe(copied);
});

test("no arrow key seems to do nothing, and all of them get to the end", () => {
  const body = "# a *b*\n- **c** ~~d *e*~~f\n\n***g*** h\n  - [ ] **i**\n**j**";
  for (const [key, start] of [["Right", 0], ["Left", body.length]] as const) {
    const text = open(`${body.slice(0, start)}|${body.slice(start)}`);
    text.click(start);

    let count = 0;
    for (let before = text.seen; ; before = text.seen, count++) {
      text.keys(key);
      if (text.seen === before) break;
    }
    // Ten letters, four spaces that are seen and five line breaks.
    expect(count).toBe(19);
  }
});

/**
 * How many sequences of keys the next test tries, and the numbers that they start from. After a
 * change in writing.ts or hiddenSigns.ts, try many more by hand, for example in Git Bash:
 * VITE_SEQUENCES=3000 VITE_SEEDS=7,8,9 npx vitest run src/canvas/writing.test.ts --testTimeout=600000
 */
const SEQUENCES = Number(import.meta.env.VITE_SEQUENCES ?? 250);
const SEEDS = String(import.meta.env.VITE_SEEDS ?? "7").split(",").map(Number);

/** Each letter with its formats, as the closed note shows them. */
function closedLook(body: string): string {
  const read = (spans: Span[], marks: string): string =>
    spans.map((span) => (typeof span === "string" ? span.replace(/./gsu, (char) => (/\p{L}/u.test(char) ? char + marks : "")) : read(span.content, marks + span.mark[0]))).join("");
  return readBody(body)
    .flatMap((block) => (block.kind === "list" ? block.items.map(({ content }) => content) : [block.content]))
    .map((content) => read(content, ""))
    .join("")
    .replace(/[bis]{2,}/g, (marks) => [...marks].sort().join(""));
}

/** The same for the open one. */
function openLook({ state }: Text["target"]): string {
  let look = "";
  for (let number = 1; number <= state.doc.lines; number++) {
    const line = lookAt(state, state.doc.line(number).from);
    for (let at = line.content; at < line.to; at++) {
      const char = state.sliceDoc(at, at + 1);
      if (!/\p{L}/u.test(char)) continue;
      look += char + line.pairs.filter(({ start, end }) => start <= at && at < end).map(({ mark }) => mark[0]).sort().join("");
    }
  }
  return look;
}

test.each(SEEDS)("whatever is pressed, no letter is lost and no hidden sign comes into view (%i)", (first) => {
  let seed = first;
  const next = (count: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % count;
  };
  const letters = (text: string) => text.replace(/[^A-Zğüşöçıİ]/gu, "");
  const formats = ["Ctrl+B", "Ctrl+I", "Strike", "Ctrl+B", "List", "Checklist", "Heading"];
  const moves = ["Left", "Right", "Ctrl+Left", "Ctrl+Right", "Shift+Left", "Shift+Right"];
  const deletes = ["Backspace", "Delete", "Ctrl+Backspace", "Ctrl+Delete"];
  let keys = 0;
  for (let run = 0; run < SEQUENCES; run++) {
    let text = open(["|", "- |", "- [ ] |", "# |", "**A B** _C_ ***D***\n- ~~E *F*~~|"][next(5)]!);
    // In every fourth run signs are typed, shown and deleted by hand too.
    const isWild = run % 4 === 3;
    const story: string[] = [JSON.stringify(text.seen)];
    const check = (isRight: boolean, rule: string) => {
      if (!isRight) expect.fail([rule, ...story].join("\n"));
    };
    for (let key = 0; key < 30; key++) {
      keys++;
      const before = text.seen;
      const raw = text.raw;
      const { main } = text.target.state.selection;
      const what = next(isWild ? 24 : 20);
      let name = "";
      let typed: string | null = null;
      if (what < 6) typed = ["A", "ş", " ", "Ğ", "C", " "][what]!;
      else if (what < 8) name = "Enter";
      else if (what < 11) name = formats[next(formats.length)]!;
      else if (what < 14) name = moves[next(moves.length)]!;
      else if (what < 16) name = deletes[next(deletes.length)]!;
      else if (what === 16) name = ["Ctrl+Z", "Ctrl+Y", "Ctrl+A"][next(3)]!;
      else if (what === 17 || what === 18) {
        const [from, to] = [next(raw.length + 1), next(raw.length + 1)];
        name = `click ${from} ${to}`;
        if (what === 17) text.click(from);
        else text.click(from, to);
      } else if (what === 19) {
        if (next(2)) {
          name = "paste";
          text.paste(["A\nŞ", "- A\n\nB C\n", "**A** B"][next(3)]!);
        } else {
          name = "open again";
          text = open(`${text.note}|`);
        }
      } else if (what < 22) typed = ["*", "**", "~~", "_", "- ", "# "][next(6)]!;
      else {
        name = "double click";
        text.doubleClick(next(raw.length + 1));
      }
      if (typed !== null) text.type(typed);
      else if (commands[name]) text.keys(name);
      const now = text.seen;
      story.push(`${typed === null ? name : `type ${JSON.stringify(typed)}`}: ${JSON.stringify(now)}   ${JSON.stringify(text.raw)} -> ${JSON.stringify(text.note)}`);
      check(letters(text.note) === letters(text.raw), "The note has all letters of the field.");
      if (typed !== null && letters(typed) === typed) {
        // An item without a text is one only while the cursor is in it.
        const bare = (seen: string) => seen.replace(/^(\|?) *(- (\[[ x]\] )?|#+ )/gm, "$1").replace(/[•☐☑§]/g, "");
        const wanted = [before, bare(before)].map((seen) => bare(seen.replace(/\|([^]*\|)?/, `${typed}|`)));
        if (!isWild) check(wanted.includes(bare(now)), "A letter comes to the cursor.");
      }
      const isDeleting = deletes.includes(name) || name === "Ctrl+Z" || name === "Ctrl+Y";
      if (main.empty && !isDeleting && typed === null && name !== "paste") check(letters(text.raw) === letters(raw), "The key takes no letter.");
      if (isWild) continue;
      check(!/[*_~]/.test(now), "No sign is seen.");
      // Otherwise there are signs around the cursor that change when it goes on.
      if (text.raw === text.note) check(openLook(text.target) === closedLook(text.note), `The open note looks like the closed one. ${openLook(text.target)} ${closedLook(text.note)}`);
      if (main.empty && (name === "Left" || name === "Right")) {
        const isAtEnd = name === "Left" ? /^[•☐☑§]?\|/.test(before) : before.endsWith("|");
        check(isAtEnd || now !== before, "The key does something.");
      }
    }
  }
  expect(keys).toBe(SEQUENCES * 30);
});

const sentence = "Lorem **ipsum** dolor sit amet, *consectetur* adipiscing elit sed do eiusmod ";
const inOneLine = (size: number) => sentence.repeat(Math.ceil(size / sentence.length));

// The limits are far above the usual times. They are for a time that grows with the square of the length.
test.each([
  ["a line with as many signs as can be hidden", inOneLine(19_900), "x **a** "],
  ["a line of nothing but signs", "*a* ".repeat(4_900), "x **a** "],
  ["many lines", (sentence + "\n").repeat(13_000), "x **a** "],
])("writing in %s takes no time", (_name, body, typed) => {
  const text = open(body.slice(0, 40) + "|" + body.slice(40));
  const start = performance.now();
  text.type(typed);
  text.keys("Ctrl+B", "Left", "Ctrl+Left", "Ctrl+Backspace", "Delete", "Enter", "Backspace", "Ctrl+Z", "Ctrl+Y");
  text.click(text.raw.length);
  text.keys("Ctrl+Left", "Ctrl+Backspace");
  text.doubleClick(30);
  text.type(typed);
  text.keys("Ctrl+A");
  markedText(text.target.state);
  expect(performance.now() - start).toBeLessThan(20_000);
}, 60_000);

// One key can put thousands of pairs wrong, one after the other. Each of these took 10 to 40 seconds
// when the line was read again for every one of them, and now it is one or two at most.
test.each<[string, string, string, number, (text: Text) => void]>([
  ["a typed sign takes the signs of all pairs", "", "a**b**", 0, (text) => text.type("**")],
  ["a typed sign leaves many signs behind", "~~", "~~**a", 9951, (text) => text.paste("~~")],
  ["pasted signs change many pairs", "", "**a**~~**a***a*(", 0, (text) => text.paste("**")],
  ["Ctrl+Backspace with many crossing pairs", "**", "**~~*a*", 2, (text) => text.keys("Ctrl+Backspace")],
  ["Enter in nothing but signs", ".a", "*~~", 12_847, (text) => text.keys("Enter")],
])("one key in a long line: %s", (_name, head, piece, place, press) => {
  const text = open(head + piece.repeat(Math.floor(19_900 / piece.length)));
  text.click(place);
  const letters = text.raw.match(/[ab]/g);
  const start = performance.now();
  press(text);
  expect(performance.now() - start).toBeLessThan(6000);
  expect(text.raw.match(/[ab]/g)).toEqual(letters);
}, 120_000);

test("a formatted text of a megabyte can be pasted in bold text", () => {
  const text = open("**one| two**");
  const start = performance.now();
  text.paste((sentence + "\n").repeat(13_000));
  expect(performance.now() - start).toBeLessThan(20_000);
  const letters = (raw: string) => raw.replace(/[*\s]/g, "");
  expect(letters(text.raw)).toBe(letters("one" + sentence.repeat(13_000) + "two"));
}, 60_000);

test("a very long text shows its signs until it is opened again", () => {
  const long = "a **b**\n- [ ] c " + "d ".repeat(10_000);
  const text = open("**e**\n- f |");
  text.paste(long);
  expect(text.seen).toBe(`**e**\n- f ${long}|`);
  text.keys("Ctrl+B", "Ctrl+I", "List", "Enter");
  text.type("*g*");
  expect(text.seen).toBe(`**e**\n- f ${long}\n*g*|`);
  text.keys("Ctrl+Z", "Ctrl+Z", "Ctrl+Z");
  expect(text.seen).toBe("**e**\n- f |");
  text.keys("Ctrl+Y");
  expect(text.raw).toBe(`**e**\n- f ${long}`);
});

test("an empty format is not saved when a text gets very long, and does not come back", () => {
  const text = open("a |");
  text.keys("Ctrl+B");
  text.paste("c ".repeat(10_001));
  text.keys("Ctrl+Z");
  expect(text.note).toBe("a ");
});

test.each([
  ["emoji", "😀"],
  ["emoji made of several", "👩🏽‍🚀"],
  ["flags", "🇹🇷"],
  ["letters with a mark", "e\u0301"],
])("no half character stays of a very long word of %s", (_name, char) => {
  const rest = (raw: string) => raw.replaceAll(char, "");
  // Wherever the word is cut, it is between two characters.
  for (const [start, end] of [["", ""], ["x ", ""], [".", "."], ["a", "."]] as const) {
    const text = open(`${start}${char.repeat(1500)}${end}|`);
    let left = text.raw.length;
    while (text.raw.length > start.length) {
      text.doubleClick(left);
      const { from, to } = text.target.state.selection.main;
      expect(rest(text.raw.slice(from, to))).toMatch(/^[a.]*$/);
      text.click(left);
      text.keys("Ctrl+Backspace");
      expect(text.raw.length).toBeLessThan(left);
      expect((start + end).includes(rest(text.raw))).toBe(true);
      left = text.raw.length;
    }
  }
});
