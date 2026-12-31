import { describe, expect, test } from "vitest";
import { readBody, readLineStart, readPairs, type Span } from "./markup";
import { asOld, settle, waitingPairs } from "./hiddenSigns";
import {
  enterKey,
  formatsAt,
  takeEnterBack,
  toggleFormat,
  type Edit,
  type Entered,
  type Field,
  type Format,
} from "./markupEdits";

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
  // The sign in front of a word belongs to it.
  ["italic", "bir %5|0", "bir *%5|0*"],
  ["italic", "|%50 iki", "*|%50* iki"],
  ["italic", "(-|3)", "(*-|3*)"],
  ["bold", "@|ev", "**@|ev**"],
  ["italic", "#eti|ket", "*#eti|ket*"],
  ["italic", "bir ‹§5›", "bir *‹§5›*"],
  ["italic", "‹+5 −3›", "*‹+5 −3›*"],
  // But not one between two words, or a dash that is no minus.
  ["italic", "3-5|5", "3-*5|5*"],
  ["italic", "a@b|c", "a@*b|c*"],
  ["italic", "-a|b", "-*a|b*"],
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
  // At the end of formatted text the next line has the same formats.
  ["**süt|**", "**süt**\n**|**"],
  ["*süt|*", "*süt*\n*|*"],
  ["_süt|_", "_süt_\n_|_"],
  ["~~süt|~~", "~~süt~~\n~~|~~"],
  ["***süt|***", "***süt***\n***|***"],
  ["**_~~süt|~~_**", "**_~~süt~~_**\n**_~~|~~_**"],
  ["~~*bir **iki|***~~", "~~*bir **iki***~~\n~~***|***~~"],
  ["- **süt|**", "- **süt**\n- **|**"],
  ["* **süt|**", "* **süt**\n* **|**"],
  ["a\n  - [x] *süt|*\nb", "a\n  - [x] *süt*\n  - [ ] *|*\nb"],
  ["- **süt |**", "- **süt** \n- **|**"],
  ["**süt|**  ", "**süt**\n**|**  "],
  ["# a _b|_\nc", "# a _b_\n_|_\nc"],
  ["**a ‹b›**", "**a** \n**|**"],
  ["**a‹b**\n**c›**", "**a**\n|"],
  // Without anything after them the formats end.
  ["**süt**\n**|**", "**süt**\n\n|"],
  ["- **süt**\n- ***|***", "- **süt**\n|"],
  // Where the line goes on behind the closing signs, it goes past them first.
  ["**süt|** ve", "**süt**\n| ve"],
  ["- [ ] ~~*süt|*~~ al", "- [ ] ~~*süt*~~\n- [ ] | al"],
  // Signs with nothing in them go.
  ["- a **|**", "- a \n- |"],
  ["a\n~~*|*~~\nb", "a\n\n|\nb"],
  ["- a\n- **|**\nb", "- a\n|\nb"],
  ["**a *|***", "**a** \n**|**"],
  ["**a ~~|~~**", "**a** \n**|**"],
  ["- **a ~~|~~**", "- **a** \n- **|**"],
  // Signs around what cannot be italic are not torn apart either.
  ["*...|*", "*...*\n|"],
  ["~~*...|*~~", "~~*...*~~\n~~|~~"],
  ["*.jpg;|*.png", null],
  // In the middle of formatted text both lines have the formats.
  ["**a|b**", "**a**\n**|b**"],
  ["**one |two**", "**one** \n**|two**"],
  ["**one| two**", "**one**\n **|two**"],
  ["*a|b* ~~c~~", "*a*\n*|b* ~~c~~"],
  ["_a |b_", "_a_ \n_|b_"],
  ["x ~~a|b~~ y", "x ~~a~~\n~~|b~~ y"],
  ["***a|b***", "***a***\n***|b***"],
  ["**a *b|c* d**", "**a *b***\n***|c* d**"],
  ["~~a **b *c|d* e** f~~", "~~a **b *c***~~\n~~***|d* e** f~~"],
  ["# **a|b**", "# **a**\n**|b**"],
  ["- **a |b**", "- **a** \n- **|b**"],
  ["- [x] ~~*a|b*~~\nc", "- [x] ~~*a*~~\n- [ ] ~~*|b*~~\nc"],
  // It goes past the signs that end here, and the others go on.
  ["**a *b|* c**", "**a *b***\n **|c**"],
  ["**a *b |* c**", "**a *b*** \n **|c**"],
  // Right behind the opening signs nothing is left before the break.
  ["**|a**", "\n**|a**"],
  ["***|a***", "\n***|a***"],
  ["*|*a**", "\n**|a**"],
  ["- **|a**", "- \n- **|a**"],
  ["**a *|b***", "**a** \n***|b***"],
  ["**a ~~|~~ b**", "**a** \n **|b**"],
  // Before the sign of the next word there is nothing to go past.
  ["**a *b* |*c* d**", "**a *b*** \n***|c* d**"],
  ["**a *b*  |*c***", "**a *b***  \n***|c***"],
  ["***b* |*c***", "***b*** \n***|c***"],
  ["~~a *b* |*c*~~", "~~a *b*~~ \n~~*|c*~~"],
  ["*a **b** |**c***", "*a **b*** \n***|c***"],
  ["- **a *b* |*c***", "- **a *b*** \n- ***|c***"],
  // What a single star cannot stand before gets underlines, and dots alone cannot be italic.
  ["*a| / b*", "*a*\n _|/ b_"],
  ["*...|a*", "...\n*|a*"],
  ["*a|...*", "*a*\n|..."],
  // The selection goes first.
  ["**a‹b›c**", "**a**\n**|c**"],
  ["**a‹b› c** d", "**a**\n **|c** d"],
  ["**a‹b›**", "**a**\n**|**"],
  ["**‹ab›**", "\n|"],
  ["**a‹b**\nc\n*d›e*", "**a**\n*|e*"],
  ["**a‹b** c› d", "**a**\n| d"],
  ["- a‹b\n- **c›d**", "- a\n- **|d**"],
  // Up to the end of an inner format, with a space behind it, as after a double-click.
  ["**a *b‹x›* c**", "**a *b***\n **|c**"],
  ["*a **‹b›** c*", "*a* \n *|c*"],
  ["- *a **‹b›** c*", "- *a* \n-  *|c*"],
  ["~~a **b *‹c›*** d~~", "~~a **b**~~ \n ~~|d~~"],
  // From the sign of an item or a heading on.
  ["‹- **one ›two**", "\n**|two**"],
  ["‹# **a ›b**", "\n**|b**"],
  ["-‹ **a ›b**", "-\n**|b**"],
  ["x\n‹- a\n- [ ] **b\n- **c ›d** e", "x\n\n**|d** e"],
  ["‹- a\n- ›**b**", null],
  ["‹- ›a", null],
  ["a‹b›c", null],
  ["**a** ‹b›c", null],
  // No valid format stays plain text.
  ["**a|b", null],
  ["en*boy|en*yükseklik", null],
  ["2 * 3 |* 4", null],
  ["**a *b* |**", "**a *b*** \n**|**"],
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

test.each(['"merhaba"', "(bkz. 3)", "“merhaba”", "‘merhaba’", "«merhaba»", '("merhaba")', "🇹🇷 bayrak", "🇹🇷", "'n'", "#etiket", "€5", "%50", "@ev", "§5", "+5", "-3", "−3 derece"])(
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

/** Signs with nothing in them wait for the next letter, and are not in the note until then. */
const shownText = (now: Field) => {
  if (now.start !== now.end) return now.text;
  const at = now.text.lastIndexOf("\n", now.start - 1) + 1;
  const waiting = waitingPairs(now.text.slice(at).split("\n", 1)[0]!, at, now.start);
  const empty = waiting.filter(({ start, end }) => /^[*_~]*$/.test(now.text.slice(start, end)));
  return settle(now.text, null, empty.map((pair) => asOld(now.text, pair))).text;
};

test("Enter changes only signs, spaces and line breaks, and adds only the signs of what goes on", () => {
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
    const after = shownText(apply(text, edit));
    // The next item starts like the one before.
    const lines = after.split("\n");
    const isItem = start.startsWith("-") && lines.length === 2 && lines[1]!.startsWith(start);
    const written = isItem ? lines[0]! + lines[1]!.slice(start.length) : lines.join("");
    const words = (value: string) => value.replace(/[*_~\s]/g, "");
    const signs = (value: string) => value.replace(/[^*_~]/g, "").length;
    // Enter in an empty item takes the start away.
    const wanted = lines.length === 1 && start.startsWith("-") ? "" : words(text.text);
    expect([show(text), words(written)]).toEqual([show(text), wanted]);
    const around = formatsAt(text).map((format) => ({ bold: 4, italic: 2, strike: 4 })[format as string] ?? 0);
    const most = signs(text.text) + around.reduce((sum, count) => sum + count, 0);
    expect(signs(written), `${show(text)} -> ${after}`).toBeLessThanOrEqual(most);
  }
});

test("Enter anywhere in formatted text leaves every letter as it looked", () => {
  /** Every character that is seen, with its formats. */
  const look = (body: string) => {
    const seen: string[] = [];
    const read = (spans: Span[], marks: string) => {
      for (const span of spans) {
        if (typeof span !== "string") read(span.content, [...marks, span.mark[0]].sort().join(""));
        // The sign of an item with nothing but signs in it is text.
        else for (const char of span) if (/[^\s-]/.test(char)) seen.push(char + marks);
      }
    };
    for (const block of readBody(body)) {
      if (block.kind !== "list") read(block.content, "");
      else for (const item of block.items) read(item.content, "");
    }
    return seen;
  };
  const next = numbers(9);
  const choose = numbers(10);
  /** A cursor never stands in the middle of an emoji. */
  const placeIn = (text: string, random = next) => {
    const at = random(text.length + 1);
    return /[\udc00-\udfff]/.test(text[at] ?? "") ? at + 1 : at;
  };
  /** Every character outside of the selection that is seen, with its formats. */
  const lookOutside = ({ text, start, end }: Field) => {
    const seen: string[] = [];
    let at = 0;
    for (const line of text.split("\n")) {
      const from = readLineStart(line)?.length ?? 0;
      const pairs = readPairs(line.slice(from));
      for (let i = from; i < line.length; i++) {
        const place = i - from;
        const around = pairs.filter((pair) => pair.from <= place && place < pair.to);
        const isSign = around.some((pair) => place < pair.start || place >= pair.end);
        if (isSign || !/[^\s-]/.test(line[i]!) || (at + i >= start && at + i < end)) continue;
        seen.push(line[i]! + around.map((pair) => pair.mark[0]).sort().join(""));
      }
      at += line.length + 1;
    }
    return seen;
  };
  const parts = ["bir", "iki", " ", " ", " ", "*", "*", "**", "**", "~~", "_", ".", "/", "(", "5", "😀"];
  let split = 0;
  let selected = 0;
  let line = "";
  for (let run = 0; run < 40000; run++) {
    const body = Array.from({ length: 3 + next(12) }, () => parts[next(parts.length)]).join("");
    let text = (next(3) === 0 && !/^\s/.test(body) ? "- " : "") + body;
    // Every second text has only signs that belong together.
    if (run % 2) {
      text = text.replace(/[*_~]/g, "");
      for (let click = 0; click < 4; click++) {
        const [a, b] = [placeIn(text), placeIn(text)].sort((a, b) => a - b);
        text = press({ text, start: a!, end: b! }, (["bold", "italic", "strike"] as const)[next(3)]!).text;
      }
    }
    const start = placeIn(text);
    const before = { text, start, end: start };
    const after = apply(before, enterKey(before));
    expect(apply(after, takeEnterBack(after, [{ before, after }])?.edit ?? null), show(before)).toEqual(before);
    if (run % 2) {
      // The selection goes, also over two lines, and what is left of it and right of it looks as before.
      const both = run % 4 === 1 ? text : `${line}\n${text}`;
      line = text;
      const [from, to] = [placeIn(both, choose), placeIn(both, choose)].sort((a, b) => a - b);
      const chosen = { text: both, start: from!, end: to! };
      const left = apply(chosen, enterKey(chosen));
      if (left !== chosen && from !== to) {
        const story = `${show(chosen)} -> ${show(left)}`;
        const [was, is] = [lookOutside(chosen), lookOutside({ ...left, text: shownText(left) })];
        expect(is.length, story).toBe(was.length);
        is.forEach((char, at) => {
          const isFine = char === was[at] || (!/^[\p{L}\p{N}\ud800-\udfff]/u.test(char) && char === was[at]!.replace("i", ""));
          expect(isFine, story).toBe(true);
        });
        expect(apply(left, takeEnterBack(left, [{ before: chosen, after: left }])?.edit ?? null), story).toEqual(chosen);
        selected++;
      }
    }
    if (after === before || !after.text.includes("\n")) continue;
    // The break can make a list of a star with a space behind it, as in plain text.
    if (/^(- )?\s*\* /m.test(`${text}\n${after.text}`)) continue;
    // Signs with nothing in them go, and others may find a partner then.
    if (after.text.replace(/[^*_~]/g, "").length < text.replace(/[^*_~]/g, "").length) continue;
    const [was, is] = [look(text), look(shownText(after))];
    if (formatsAt(before).some((format) => format !== "list")) split++;
    const story = `${show(before)} -> ${show(after)}`;
    expect(is.length, story).toBe(was.length);
    is.forEach((char, at) => {
      // Dots alone cannot be italic.
      const isFine = char === was[at] || (!/^[\p{L}\p{N}😀]/u.test(char) && char === was[at]!.replace("i", ""));
      expect(isFine, story).toBe(true);
    });
  }
  expect(split).toBeGreaterThan(1000);
  expect(selected).toBeGreaterThan(1000);
});

test("Backspace takes back one Enter after the other, and only where the cursor was left by it", () => {
  const entered: Entered[] = [];
  const enter = (before: Field) => {
    const after = apply(before, enterKey(before));
    entered.push({ before, after });
    return after;
  };
  const back = (now: Field) => {
    const taken = takeEnterBack(now, entered);
    return taken && show(apply(now, taken.edit));
  };
  const first = enter(field("**one |two**"));
  const second = enter(first);
  expect(back(second)).toBe(show(first));
  // Again, as after Ctrl+Z.
  expect(back(second)).toBe(show(first));
  expect(back(first)).toBe("**one |two**");
  expect(back(enter(field("- one |two")))).toBe("- one |two");
  expect(back(enter(field("- a\n- [ ] |")))).toBe("- a\n- [ ] |");
  expect(back(enter(field("**süt |** ve")))).toBe("**süt |** ve");
  // Something was typed since then, or the cursor is elsewhere.
  expect(back(field("**one** \n**x|two**"))).toBeNull();
  expect(back(field("**one** \n**t|wo**"))).toBeNull();
  expect(back(field("**one** \n**|two** "))).toBeNull();
  expect(back(field("**one** \n‹**›two**"))).toBeNull();
});

describe("holding Backspace after Enter", () => {
  /** A text field with the Enters that it remembers. */
  const open = (now: Field) => {
    let entered: Entered[] = [];
    const replace = (from: number, to: number, insert = "") => {
      const at = from + insert.length;
      now = { text: now.text.slice(0, from) + insert + now.text.slice(to), start: at, end: at };
    };
    return {
      now: () => now,
      moveTo: (start: number, end = start) => (now = { ...now, start, end }),
      enter: () => {
        const edit = enterKey(now);
        if (!edit) return replace(now.start, now.end, "\n");
        const before = now;
        now = apply(now, edit);
        entered.push({ before, after: now });
      },
      /** Ctrl+Backspace deletes a whole word, and it takes no Enter back. */
      deleteWord: () => replace(now.text.slice(0, now.start).search(/(\s+|\S+)$/), now.start),
      backspace: () => {
        const back = takeEnterBack(now, entered);
        if (back) {
          now = apply(now, back.edit);
          entered = back.entered;
        } else if (now.start !== now.end) replace(now.start, now.end);
        else replace(now.start - ([...now.text.slice(0, now.start)].at(-1)?.length ?? 0), now.start);
      },
    };
  };

  test.each(["- |", "- a\n- |", "- a\n- [ ] |", "- **a**\n- |", "- **a |b**", "- a\n  - |"])(
    "gets from %j to the start",
    (text) => {
      const note = open(field(text));
      note.enter();
      const broken = note.now();
      note.backspace();
      expect(show(note.now())).toBe(text);
      let presses = 1;
      for (; note.now().start > 0 && presses < 100; presses++) note.backspace();
      expect(show(note.now())).toMatch(/^\|/);
      expect(presses).toBeLessThanOrEqual(Math.max(text.length, broken.text.length) + 1);
      note.moveTo(0, note.now().text.length);
      note.backspace();
      expect(note.now().text).toBe("");
    },
  );

  test("gets to the start of any text, after any Enters", () => {
    const next = numbers(11);
    const parts = ["a", "b ", " ", "*", "**", "~~", "_", "😀", "\n", "\n- ", "\n- [ ] ", "\n1. ", "\n# "];
    let ended = 0;
    for (let run = 0; run < 20000; run++) {
      const text = `${next(2) ? "- " : ""}${Array.from({ length: 1 + next(8) }, () => parts[next(parts.length)]).join("")}`;
      const place = () => {
        const { text } = note.now();
        const at = next(text.length + 1);
        return /[\udc00-\udfff]/.test(text[at] ?? "") ? at + 1 : at;
      };
      const note = open({ text, start: text.length, end: text.length });
      let longest = text.length;
      const enters = 1 + next(5);
      for (let press = 0; press < enters; press++) {
        if (next(4) === 0) note.moveTo(...([place(), place()].sort((a, b) => a - b) as [number, number]));
        else if (next(4) === 0) note.moveTo(place());
        const { length } = note.now().text;
        note.enter();
        if (note.now().text.length < length) ended++;
        longest = Math.max(longest, note.now().text.length);
      }
      const story = `${JSON.stringify(text)} -> ${show(note.now())}`;
      let presses = 0;
      while ((note.now().start > 0 || note.now().end > 0) && presses < 200) {
        const { start, end } = note.now();
        if (run % 2 && start > 0 && start === end && next(3) === 0) note.deleteWord();
        else note.backspace();
        presses++;
      }
      expect(presses, story).toBeLessThanOrEqual(longest + enters);
    }
    expect(ended).toBeGreaterThan(1000);
  });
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
