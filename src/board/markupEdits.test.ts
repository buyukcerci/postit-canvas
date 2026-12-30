import { describe, expect, test } from "vitest";
import { readBody, type Span } from "./markup";
import { enterKey, formatsAt, toggleFormat, type Edit, type Field, type Format } from "./markupEdits";

/** "|" is the cursor, and "‹" and "›" are around a selection. */
function field(shown: string): Field {
  const text = shown.replace(/[|‹›]/g, "");
  const start = shown.search(/[|‹]/);
  return { text, start, end: shown.includes("›") ? shown.indexOf("›") - 1 : start };
}

function show({ text, start, end }: Field): string {
  if (start === end) return `${text.slice(0, start)}|${text.slice(start)}`;
  return `${text.slice(0, start)}‹${text.slice(start, end)}›${text.slice(end)}`;
}

function apply(before: Field, edit: Edit | null): Field {
  if (!edit) return before;
  const text = before.text.slice(0, edit.from) + edit.insert + before.text.slice(edit.to);
  return { text, start: edit.start, end: edit.end };
}

const press = (before: Field, format: Format) => apply(before, toggleFormat(before, format));

/** Each has the button, the text before, and the text after the click. A second click brings the first text back. */
test.each<[Format, string, string]>([
  ["bold", "bir ‹iki› üç", "bir **‹iki›** üç"],
  ["italic", "‹ışık›", "*‹ışık›*"],
  ["strike", "şu ‹İyi ğ› 😀", "şu ~~‹İyi ğ›~~ 😀"],
  ["bold", "‹😀›", "**‹😀›**"],
  // The word at the cursor, or the place for a new one.
  ["bold", "bir ık|ışık üç", "bir **ık|ışık** üç"],
  ["bold", "sö|z", "**sö|z**"],
  ["italic", "|söz", "*|söz*"],
  ["bold", "|", "**|**"],
  ["italic", "a | b", "a *|* b"],
  ["strike", "- |", "- ~~|~~"],
  ["bold", "https://example.com/a|b_c", "**https://example.com/a|b_c**"],
  // With other formats.
  ["italic", "**‹iki›**", "***‹iki›***"],
  ["bold", "*‹iki›*", "***‹iki›***"],
  ["bold", "~~bir ‹iki›~~", "~~bir **‹iki›**~~"],
  // Each line on its own, without its signs.
  ["bold", "a‹b\n\n- [ ] cd\n# e›f", "a**‹b**\n\n- [ ] **cd**\n# **e›**f"],
  ["heading", "bi|r", "# bi|r"],
  ["heading", "|", "# |"],
  ["list", "‹bir\n\niki›", "- ‹bir\n\n- iki›"],
  ["list", "  a|", "  - a|"],
  ["check", "bir\n‹iki\n›üç", "bir\n- [ ] ‹iki\n›üç"],
])("%s: %s becomes %s and goes back", (format, before, after) => {
  const once = press(field(before), format);
  expect(show(once)).toBe(after);
  expect(formatsAt(field(before))).not.toContain(format);
  expect(formatsAt(once)).toContain(format);
  expect(show(press(once, format))).toBe(before);
});

test.each<[string, Format, string, string]>([
  ["spaces at the ends stay outside", "bold", "a‹ b ›c", "a‹ **b** ›c"],
  ["selected signs are taken too", "bold", "‹**a**›", "‹a›"],
  ["half a sign counts as a whole one", "bold", "*‹*a*›*", "‹a›"],
  ["only the selected part loses its mark", "bold", "**bir ‹iki› üç**", "**bir** ‹iki› **üç**"],
  ["bold works inside of a word", "bold", "bir‹ler›", "bir**‹ler›**"],
  ["italic takes the whole word", "italic", "kitap‹lar› al", "*kitap‹lar›* al"],
  ["and whole words at both ends", "italic", "b‹ir ik›i", "*b‹ir ik›i*"],
  ["it is taken from whole words too", "italic", "*bir ki‹tap› al*", "*bir* ki‹tap› *al*"],
  ["and over other signs in a word", "italic", "kitap**‹lar›** al", "*kitap**‹lar›*** al"],
  ["also with underlines", "italic", "_bir ‹iki›_", "_bir_ ‹iki›"],
  ["quotes can be italic", "italic", "‹\"çok\"› iyi", "*‹\"çok\"›* iyi"],
  ["dots at the start are italic too", "italic", "‹...çok› iyi", "*‹...çok›* iyi"],
  ["and the sign of a tag", "italic", "bir ‹#etiket›", "bir *‹#etiket›*"],
  ["and that of a currency", "italic", "‹€5› son", "*‹€5›* son"],
  ["they lose it again", "italic", "*‹...çok›* iyi", "‹...çok› iyi"],
  ["with bold", "italic", "**‹...çok›**", "***‹...çok›***"],
  ["and without a selection it ends", "italic", "~~*€5|*~~", "~~*€5*|~~"],
  ["what cannot start with italic stays outside", "italic", "‹/çok› iyi", "‹/*çok›* iyi"],
  ["a sign at the end stays inside", "italic", "‹Dur!›", "*‹Dur!›*"],
  ["an underline is taken away too", "italic", "_a|b_", "a|b"],
  ["an emoji is a word", "strike", "👍🏽|", "~~👍🏽|~~"],
  ["signs beside the cursor get others around them", "italic", "**iki**|", "***iki**|*"],
  ["at the end of a mark it ends", "bold", "a **söz|** b", "a **söz**| b"],
  ["italic too", "italic", "*söz|*", "*söz*|"],
  ["with an underline too", "italic", "_söz|_", "_söz_|"],
  ["strikethrough too", "strike", "~~söz|~~", "~~söz~~|"],
  ["and goes on with the next click", "bold", "**söz**|", "**söz|**"],
  ["the inner one ends alone", "bold", "***söz|***", "***söz**|*"],
  ["the outer one ends with the inner one", "italic", "***söz|***", "***söz***|"],
  ["a space before the signs goes behind them", "bold", "**söz |**", "**söz** |"],
  ["in front of a mark the cursor goes into it", "bold", "|**söz**", "**|söz**"],
  ["empty signs go, also around others", "bold", "a **~~|~~** b", "a ~~|~~ b"],
  ["and inside of others", "strike", "a **~~|~~**", "a **|**"],
  ["and with only a space in them", "bold", "a ** |** b", "a  | b"],
  ["with a selected word it is taken", "bold", "**‹söz›**", "‹söz›"],
  ["marked parts are joined", "bold", "‹bir **iki** üç›", "**‹bir iki üç›**"],
  ["a mark grows to the selection", "bold", "**bir ‹iki** üç›", "**bir ‹iki üç›**"],
  ["signs do not cross", "italic", "‹bir **iki› üç**", "*‹bir **iki› üç***"],
  ["a line with the mark keeps it when others get it", "strike", "‹~~a~~\nb›", "‹~~a~~\n~~b›~~"],
  ["the cursor in front of the signs of a line", "bold", "|- a", "- **|a**"],
  ["a smaller heading is a heading", "heading", "### a|", "a|"],
  ["a list becomes a checklist", "check", "‹- a\n  * b›", "- [ ] ‹a\n  - [ ] b›"],
  ["a checklist becomes a list", "list", "- [x] a|", "- a|"],
  ["a list becomes a heading", "heading", "  - a|", "# a|"],
  ["a heading becomes a list", "list", "## a|", "- a|"],
  ["some lines of a list", "list", "‹- a\nb›", "‹- a\n- b›"],
  ["a line that separates is left alone", "list", "‹a\n- - -\nb›", "- ‹a\n- - -\n- b›"],
  ["also when the list goes", "list", "‹- a\n* * *\n- b›", "‹a\n* * *\nb›"],
  ["and by itself", "list", "- - -|", "- - -|"],
  // The sign after the cursor begins the next italic word, it does not end the bold text.
  ["before a second italic word bold goes as a whole", "bold", "**a *b* |*c* d**", "a *b* |*c* d"],
  ["also at the end", "bold", "**bir *iki* |*üç***", "bir *iki* |*üç*"],
])("%s", (_, format, before, after) => {
  expect(show(press(field(before), format))).toBe(after);
});

test("nothing happens where a format is impossible", () => {
  expect(toggleFormat(field("a‹  ›b"), "bold")).toBeNull();
  expect(toggleFormat(field("https://exam‹ple›.com"), "bold")).toBeNull();
});

test("the formats at the cursor and of a selection are known", () => {
  expect(formatsAt(field("- [ ] **a *b|* c**"))).toEqual(["bold", "italic", "check"]);
  expect(formatsAt(field("**a** b|"))).toEqual([]);
  // What is typed next has these formats.
  expect(formatsAt(field("**a|**"))).toEqual(["bold"]);
  expect(formatsAt(field("**a |**"))).toEqual(["bold"]);
  expect(formatsAt(field("**a**|"))).toEqual([]);
  expect(formatsAt(field("|**a**"))).toEqual([]);
  expect(formatsAt(field("***a**|*"))).toEqual(["italic"]);
  expect(formatsAt(field("***a***|"))).toEqual([]);
  expect(formatsAt(field("**|**"))).toEqual(["bold"]);
  expect(formatsAt(field("***|***"))).toEqual(["bold", "italic"]);
  expect(formatsAt(field("a **b ~~|~~**"))).toEqual(["bold", "strike"]);
  expect(formatsAt(field("** |**"))).toEqual([]);
  expect(formatsAt(field("## a|"))).toEqual(["heading"]);
  expect(formatsAt(field("‹**a** b›"))).toEqual([]);
  expect(formatsAt(field("‹**a** **b**\n**c**›"))).toEqual(["bold"]);
  expect(formatsAt(field("‹- a\n- [ ] b›"))).toEqual([]);
  expect(formatsAt(field("2 *| 3"))).toEqual([]);
  expect(formatsAt(field("- - -|"))).toEqual([]);
  expect(formatsAt(field("‹- a\n- - -\n- b›"))).toEqual(["list"]);
});

test.each([
  ["- süt|", "- süt\n- |"],
  ["* a|b", "* a\n* |b"],
  ["  - a|\nson", "  - a\n  - |\nson"],
  ["- [x] ışık|", "- [x] ışık\n- [ ] |"],
  ["- a‹b›c", "- a\n- |c"],
  // It goes past closing signs first, in every line.
  ["- **süt|**", "- **süt**\n- |"],
  ["- [ ] ~~*süt|*~~ al", "- [ ] ~~*süt*~~\n- [ ] | al"],
  ["- **süt |**", "- **süt** \n- |"],
  ["**süt|**", "**süt**\n|"],
  ["# a _b|_\nc", "# a _b_\n|\nc"],
  // Signs with nothing in them go.
  ["- a **|**", "- a \n- |"],
  ["a\n~~*|*~~\nb", "a\n\n|\nb"],
  ["- a\n- **|**\nb", "- a\n|\nb"],
  ["**a *|***", "**a** \n|"],
  ["**a ~~|~~**", "**a** \n|"],
  ["- **a ~~|~~**", "- **a** \n- |"],
  // Signs around what cannot be italic are not torn apart either.
  ["*...|*", "*...*\n|"],
  ["~~*...|*~~", "~~*...*~~\n|"],
  ["*.jpg;|*.png", null],
  // Before the sign of the next word there is nothing to go past.
  ["**a *b* |*c* d**", null],
  ["**a *b*  |*c***", null],
  ["***b* |*c***", null],
  ["~~a *b* |*c*~~", null],
  ["*a **b** |**c***", null],
  ["- **a *b* |*c***", "- **a *b* \n- |*c***"],
  ["**a *b* |**", "**a *b*** \n|"],
  // A line that separates is no item.
  ["- - -|", null],
  ["* * *|", null],
  ["  - - - - |", null],
  ["- - a|", "- - a\n- |"],
  // An empty item ends the list.
  ["- a\n- |", "- a\n|"],
  ["- a\n- [ ] |\nb", "- a\n|\nb"],
  ["  - |", "|"],
  // Everywhere else Enter is what it always was.
  ["a|", null],
  ["# a|", null],
  ["|- a", null],
  ["1. a|", null],
  ["-a|", null],
  ["**a|b**", null],
  ["**a**|", null],
])("Enter: %s", (before, after) => {
  const edit = enterKey(field(before));
  expect(edit && show(apply(field(before), edit))).toBe(after);
});

/** Ctrl+I, some typing, and Ctrl+I again. */
function typeItalic(text: string): Field {
  const { text: signs, start } = press(field("|"), "italic");
  const typed = signs.slice(0, start) + text + signs.slice(start);
  return press({ text: typed, start: start + text.length, end: start + text.length }, "italic");
}

test.each(['"merhaba"', "(bkz. 3)", "“merhaba”", "‘merhaba’", "«merhaba»", '("merhaba")', "🇹🇷 bayrak", "🇹🇷", "'n'", "#etiket", "€5"])(
  "Ctrl+I, %s and Ctrl+I give italic text, and what follows is normal",
  (text) => {
    const { text: line, start } = typeItalic(text);
    expect(show({ text: line, start, end: start })).toBe(`*${text}*|`);
    expect(readBody(`${line} son`)).toEqual(readBody(`_${text}_ son`));
    expect(JSON.stringify(readBody(`${line} son`))).toContain("italic");
    for (let at = 1; at <= text.length; at++) {
      if (/[\udc00-\udfff]/.test(text[at - 1]!) || at === text.length) {
        expect(formatsAt({ text: line, start: at + 1, end: at + 1 })).toEqual(["italic"]);
      }
    }
  },
);

test("Ctrl+I, any text and Ctrl+I never leave more stars than the first press wrote", () => {
  const firsts = [..."abİ5.…,;:!?#€$%&@/\\+=<>|^`\"'“”„‘’«»()[]{}-–—•©😀", "...", "🇹🇷", "👍🏽", "->", "https://a.b/c_d"];
  for (const first of firsts) {
    for (const rest of ["", "a", " a", "merhaba", "merhaba.", " ", "...", '"', ")"]) {
      const text = first + rest;
      const after = typeItalic(text);
      const stars = after.text.replace(/[^*]/g, "");
      expect(stars.length, `${text} -> ${after.text}`).toBeLessThanOrEqual(2);
      // A space is the only thing that may have to go behind the star.
      if (/\S$/.test(text)) expect(show(after)).toBe(`*${text}*|`);
    }
  }
});

test("Enter changes only signs, spaces and line breaks, and adds no signs", () => {
  const next = numbers(5);
  const parts = ["a", "şu", " ", " ", "*", "**", "***", "~~", "_", ".", '"', "(", ")", "😀"];
  const formats: Format[] = ["bold", "italic", "strike"];
  for (let run = 0; run < 20000; run++) {
    const start = ["", "", "- ", "- [ ] ", "# "][next(5)]!;
    let text = field(`${start}|`);
    for (let step = 0; step < 7; step++) {
      if (next(3) === 0) text = press(text, formats[next(3)]!);
      else {
        const part = parts[next(run % 2 ? 4 : parts.length)]!;
        const at = text.start + part.length;
        text = { text: text.text.slice(0, text.start) + part + text.text.slice(text.start), start: at, end: at };
      }
    }
    const edit = enterKey(text);
    // "* " makes a list too, but this one counts signs.
    if (!edit || /^\s*\* /.test(text.text)) continue;
    const after = apply(text, edit).text;
    // The next item starts like the one before.
    const lines = after.split("\n");
    const isItem = start.startsWith("-") && lines.length === 2 && lines[1]!.startsWith(start);
    const written = isItem ? lines[0]! + lines[1]!.slice(start.length) : lines.join("");
    const words = (value: string) => value.replace(/[*_~\s]/g, "");
    const signs = (value: string) => value.replace(/[^*_~]/g, "").length;
    // Enter in an empty item takes the start away.
    const wanted = lines.length === 1 && start.startsWith("-") ? "" : words(text.text);
    expect([show(text), words(written)]).toEqual([show(text), wanted]);
    expect(signs(written), `${show(text)} -> ${after}`).toBeLessThanOrEqual(signs(text.text));
  }
});

describe("any mix of clicks", () => {
  const plain = (spans: Span[]): string =>
    spans.map((span) => (typeof span === "string" ? span : plain(span.content))).join("");
  const shown = (body: string) =>
    readBody(body)
      .flatMap((block): { content: Span[] }[] => (block.kind === "list" ? block.items : [block]))
      .map((part) => plain(part.content))
      .join("\n");

  test("on whole words changes the look and never the words", () => {
    const next = numbers(7);
    const words = ["bir", "İki", "şu", "ağ", "😀"];
    for (let round = 0; round < 2000; round++) {
      const start = next(3) === 0 ? "- [ ] " : "";
      let now = field(`|${start}${Array.from({ length: 2 + next(4) }, () => words[next(5)]).join(" ")}`);
      for (let click = 0; click < 4; click++) {
        const found = [...now.text.matchAll(/[\p{L}😀]+/gu)];
        const [a, b] = [found[next(found.length)]!, found[next(found.length)]!].sort((a, b) => a.index - b.index);
        now = { ...now, start: a!.index, end: b!.index + b![0].length };
        if (next(5) === 0) now.end = now.start;
        const format = (["bold", "italic", "strike"] as const)[next(3)]!;
        const isOn = formatsAt(now).includes(format);
        const after = press(now, format);
        const story = `${format}: ${show(now)} to ${show(after)}`;
        expect(formatsAt(after).includes(format), story).toBe(!isOn);
        expect(shown(after.text), story).toBe(shown(now.text));
        now = after;
      }
    }
  });
});

/** Repeatable "random" numbers. */
function numbers(seed: number): (below: number) => number {
  return (below) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
}
