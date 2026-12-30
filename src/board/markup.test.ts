import { describe, expect, test } from "vitest";
import { readBody, readNote, toggleBox, type Block, type Span } from "./markup";

const signs = { bold: "b", italic: "i", strike: "s" } as const;
const show = (spans: Span[]): string =>
  spans
    .map((span) =>
      typeof span === "string"
        ? span
        : `<${signs[span.mark]}>${show(span.content)}</${signs[span.mark]}>`,
    )
    .join("");
const showBlock = (block: Block): string => {
  if (block.kind === "text") return show(block.content);
  if (block.kind === "heading") return `<h${block.level}>${show(block.content)}`;
  return block.items
    .map(({ indent, checked, content }) => {
      const sign = checked === null ? "•" : checked ? "☑" : "☐";
      return `${indent}${sign}${show(content)}`;
    })
    .join("|");
};
const read = (body: string) => readBody(body).map(showBlock);

test.each([
  ["**Süt** al", "<b>Süt</b> al"],
  ["*eğik* ve _eğik_", "<i>eğik</i> ve <i>eğik</i>"],
  ["~~İptal~~ ışık", "<s>İptal</s> ışık"],
  ["**a *b* c**", "<b>a <i>b</i> c</b>"],
  ["***a***", "<i><b>a</b></i>"],
  ["***a** b*", "<i><b>a</b> b</i>"],
  ["***a* b**", "<b><i>a</i> b</b>"],
  ["**a *b***", "<b>a <i>b</i></b>"],
  ["*a **b***", "<i>a <b>b</b></i>"],
  ["**a***b*", "<b>a</b><i>b</i>"],
  ["~~**a** _b_~~", "<s><b>a</b> <i>b</i></s>"],
  ["**Ali**'nin **kitap**ları", "<b>Ali</b>'nin <b>kitap</b>ları"],
  ["_😀_ **🎉**🎉", "<i>😀</i> <b>🎉</b>🎉"],
  ["**!** ~~?~~", "<b>!</b> <s>?</s>"],
  ["(*a*), **b**.", "(<i>a</i>), <b>b</b>."],
  ["*a **b*", "<i>a **b</i>"],
  ["*çok* (*çok*) \"*çok*\" *çok*.", "<i>çok</i> (<i>çok</i>) \"<i>çok</i>\" <i>çok</i>."],
  ["*çok*, sonra *iki kelime* *Dur!*", "<i>çok</i>, sonra <i>iki kelime</i> <i>Dur!</i>"],
  ["*Ali*'nin *3*", "<i>Ali</i>'nin <i>3</i>"],
  ["*\"merhaba\"* son (*(bkz. 3)*)", "<i>\"merhaba\"</i> son (<i>(bkz. 3)</i>)"],
  ["*“merhaba”* *🇹🇷* *\"**a** b\"*", "<i>“merhaba”</i> <i>🇹🇷</i> <i>\"<b>a</b> b\"</i>"],
  ["*boy*yükseklik* son", "<i>boy*yükseklik</i> son"],
  ["*a***b**c", "<i>a</i><b>b</b>c"],
  ["a***b***c", "a*<b>b</b>*c"],
  ["**a *b**", "<b>a *b</b>"],
  ["**https://example.com/a_b**", "<b>https://example.com/a_b</b>"],
  ["<b>**a**</b>", "<b><b>a</b></b>"],
  ["*...merhaba* *… son* *... iki kelime*", "<i>...merhaba</i> <i>… son</i> <i>... iki kelime</i>"],
  ["*#etiket* (*€5*), *₺ 20*. *# a*", "<i>#etiket</i> (<i>€5</i>), <i>₺ 20</i>. <i># a</i>"],
  ["***...a*** ***#a*** ***€5***", "<i><b>...a</b></i> <i><b>#a</b></i> <i><b>€5</b></i>"],
  ["*%50* (*@ev*), *§5*. *\"@a b\"*", "<i>%50</i> (<i>@ev</i>), <i>§5</i>. <i>\"@a b\"</i>"],
  ["*+5* *-3* *−3,5 °C* *(+90)*", "<i>+5</i> <i>-3</i> <i>−3,5 °C</i> <i>(+90)</i>"],
  ["***%50*** ***-3*** *@**a** b*", "<i><b>%50</b></i> <i><b>-3</b></i> <i>@<b>a</b> b</i>"],
  ["**%50** ~~@ev~~ ~~*-3*~~ **-a**", "<b>%50</b> <s>@ev</s> <s><i>-3</i></s> <b>-a</b>"],
  // The second star ends the first word, whatever comes after it.
  ["*#a*-3 *5*-3 *-3*'e", "<i>#a</i>-3 <i>5</i>-3 <i>-3</i>'e"],
  ["**...a** ~~#a~~ ~~*€5*~~", "<b>...a</b> <s>#a</s> <s><i>€5</i></s>"],
  ["*\"...son\"* *...**a** b* *...\"a\"*", "<i>\"...son\"</i> <i>...<b>a</b> b</i> <i>...\"a\"</i>"],
])("%s is formatted", (body, shown) => {
  expect(read(body)).toEqual([shown]);
});

test("headings, lists and checklists are read line by line", () => {
  const body = "# Bir\n## İki **ş**\n### Üç\n- süt\n* *ekmek*\n- [ ] al\n* [x] ver\n- [X] ~~git~~\nson";
  expect(read(body)).toEqual([
    "<h1>Bir",
    "<h2>İki <b>ş</b>",
    "<h3>Üç",
    "•süt|•<i>ekmek</i>|☐al|☑ver|☑<s>git</s>",
    "son",
  ]);
});

test("a line that separates is no item of the list around it", () => {
  expect(read("- a\n- - -\n- b")).toEqual(["•a", "- - -\n", "•b"]);
  expect(read("# - - -\n- [ ] - - -\n- - a")).toEqual(["<h1>- - -", "☐- - -|•- a"]);
});

test("the place of a box is the character between its brackets", () => {
  const body = "ışık 😀\n- [ ] a\r\n  * [x] b\n- [ ]";
  const boxes = readBody(body).flatMap((block) => (block.kind === "list" ? block.items : []));
  expect(boxes.map(({ box }) => body.slice(box - 1, box + 2))).toEqual(["[ ]", "[x]", "[ ]"]);
  expect(boxes.map(({ checked }) => checked)).toEqual([false, true, false]);
});

test("ticking changes the one character of the box and nothing else", () => {
  expect(toggleBox("a\n- [ ] b", 5)).toBe("a\n- [x] b");
  expect(toggleBox("- [X] ğ", 3)).toBe("- [ ] ğ");
  expect(toggleBox("- [ ] b", 4)).toBe("- [ ] b");
  expect(toggleBox("", 3)).toBe("");
});

test("spaces and empty lines around formatted lines are kept", () => {
  // Before another block each line has its own line break, so an empty one takes a line.
  expect(read("\n\n  a\n\n# b\n\n\n- c\n  -  d\n\n e ")).toEqual([
    "\n\n  a\n\n",
    "<h1>b",
    "\n\n",
    "•c|  • d",
    "\n e ",
  ]);
});

test.each([
  "",
  "\n\n\n",
  "  two\n\n\n   three  \n",
  "1. one\n2. two",
  "2 * 3 * 4 and 2*3*4 and 2**3**4",
  "snake_case_name and _private and __init__",
  "** without an end",
  "**a and *b and ~~c",
  "**a*",
  "a ** b ** c",
  "****", "~~~~", "~a~", "~~~a~~~", "****a****",
  "*_* :* ^_^ -_-",
  "sh*t and f*ck",
  "en*boy*yükseklik", "a*b*c", "*a*b", "a*b*", "ş*ı*ğ 😀*a*b",
  "*.jpg;*.png", "src/*.ts,*.tsx", "(*) and (*)", "(*), (*a)", "\"*\", \"*\"", "*\"*\"", "\"*\" or \"*\"",
  "*#a*#b", "*€5*€6", "3*€5*2", "2 *€3 * 4", "(*€) and (*#)", "*...*", "*#*", "../*.js;*...", "*..a*",
  "*-old", "*-old *-new*", "*+a*", "*- 3*", "*% 5*", "*@*", "*-*", "*%*", "*-3*-4", "*@a*@b", "*%5*€6", "3*-5*2", "5*-3*-2", "2 *-3", "*.js *-5",
  "#tag #", "#", "# ", "#### four", " # not at the start", "a # b",
  "-", "- ", "* ", "-a", "-5", "---", "- - -", "* * *", "  -  -\t- ", "- - - - -", "* * * *\r", "-- a", "+ a", "• a",
  "[ ] a", "[x] a",
  "<b>a</b> <img src=x onerror=\"alert(1)\"> <a href=\"_x_\">",
  "https://example.com/_a_/*b*?c=~~d~~ www.example.com/_a_",
  "[*a*](https://example.com/_b_) ![_a_](b.png)",
  "C:\\_a_\\*b*",
  "a\r\nb\r\n",
  "`code` > quote | table |",
])("%j is shown exactly as it was typed", (body) => {
  const blocks = readBody(body);
  expect(blocks).toHaveLength(1);
  const [block] = blocks;
  expect(block!.kind === "text" && block!.content.join("")).toBe(body);
  // One piece, as before there were formats.
  expect(block!.kind === "text" && block!.content.length).toBeLessThanOrEqual(1);
});

test("signs do not reach over a line break", () => {
  expect(read("**a\nb**")).toEqual(["**a\nb**"]);
});

test("odd and very long text is read in no time and does not nest without end", () => {
  const depth = (spans: Span[]): number =>
    Math.max(0, ...spans.map((span) => (typeof span === "string" ? 0 : 1 + depth(span.content))));
  const parts = ["*... ", "*#a", "*a ", "**a ", "*a", "a*", "_a ", "~~a ", "*a _b **c ~~d ", "*a b* ", "***a", "*_", "<a", "[", "[](", "www.", "* "];
  for (const part of parts) {
    const line = part.repeat(20_000);
    const start = performance.now();
    for (const body of [line, line + [...line].reverse().join("")]) {
      for (const block of readBody(body)) {
        if (block.kind === "text") expect(depth(block.content)).toBeLessThanOrEqual(3);
      }
    }
    // Reading that takes the square of the length would need many seconds.
    expect(performance.now() - start, part).toBeLessThan(2000);
  }
});

describe("the text of a note is read only once", () => {
  test("as long as it is the same", () => {
    const body = "# Bir\n- iki";
    const blocks = readNote("a", body);
    readNote("b", "# other");
    expect(readNote("a", "# Bir\n" + "- iki")).toBe(blocks);
    expect(readNote("a", "# Bir\n- üç")).not.toBe(blocks);
  });
});
