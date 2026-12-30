import { describe, expect, test } from "vitest";
import { findReplacement, movePairs, withoutEmpty, type SignPair } from "./emptySigns";

/** `[` and `]` are around the signs that the app has put, in pairs from the outside in. */
function read(marked: string): { text: string; signs: SignPair[] } {
  let text = "";
  const places: number[] = [];
  for (const char of marked) {
    if (char === "[" || char === "]") places.push(text.length);
    else text += char;
  }
  const parts = Array.from({ length: places.length / 2 }, (_, i) => ({ from: places[2 * i]!, to: places[2 * i + 1]! }));
  const signs = parts.slice(0, parts.length / 2).map((open, i) => ({ open, close: parts.at(-1 - i)! }));
  return { text, signs };
}

test.each([
  ["a [**][**] b", "a  b"],
  ["a [**]x[**] b", "a **x** b"],
  ["a [**] [**] b", "a ** ** b"],
  ["[**][*][*][**]", ""],
  ["[**][*]x[*][**]", "***x***"],
  ["[**]*[**]", "*****"],
  ["**[*][*]**", "****"],
])("of %j the note gets %j", (marked, body) => {
  const { text, signs } = read(marked);
  expect(withoutEmpty(text, signs)).toBe(body);
});

describe("after a change of the text", () => {
  const after = (marked: string, next: string, cursor: number) => {
    const { text, signs } = read(marked);
    return withoutEmpty(next, movePairs(signs, findReplacement(text, next, cursor)));
  };

  test("the signs are known again wherever they are then", () => {
    expect(after("a [**][**]", "xa ****", 1)).toBe("xa ");
    expect(after("a [**][**]", "a ****x", 7)).toBe("a x");
    expect(after("a [**][**]", "a **x**", 5)).toBe("a **x**");
    expect(after("a [**]x[**]", "a ****", 4)).toBe("a ");
    // A star that was typed between the signs or behind them stays.
    expect(after("a [**][**]", "a *****", 5)).toBe("a *****");
    expect(after("a [**][**]", "a *****", 7)).toBe("a *");
    // Without its partner a sign is text like any other.
    expect(after("a [**][**]", "a ***", 3)).toBe("a ***");
    expect(after("a [**][**]", "a **", 2)).toBe("a **");
    expect(after("a [**][**]", "a", 1)).toBe("a");
    expect(after("a [**][**]", "a *x***", 4)).toBe("a *x***");
  });

  test("nothing but signs of the app is ever left out", () => {
    let seed = 3;
    const next = (count: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % count;
    };
    const parts = ["a", " ", "*", "**", "\n"];
    let found = 0;
    for (let run = 0; run < 20000; run++) {
      const [left, right] = [parts[next(5)]!, parts[next(5)]!];
      let text = `${left}****${right}`;
      const at = left.length;
      let signs: SignPair[] = [{ open: { from: at, to: at + 2 }, close: { from: at + 2, to: at + 4 } }];
      // Which characters the app has put, kept in the simplest way.
      let isPut = [...text].map((_, i) => i >= at && i < at + 4);
      for (let step = 0; step < 4; step++) {
        const [from, to] = [next(text.length + 1), next(text.length + 1)].sort((a, b) => a - b) as [number, number];
        const end = next(2) ? from : Math.min(to, from + 2);
        const insert = next(3) ? parts[next(5)]! : "";
        signs = movePairs(signs, { from, to: end, length: insert.length });
        text = text.slice(0, from) + insert + text.slice(end);
        isPut = [...isPut.slice(0, from), ...[...insert].map(() => false), ...isPut.slice(end)];
      }
      const body = withoutEmpty(text, signs);
      if (body !== text) found++;
      const kept = signs.flatMap(({ open, close }) => [open, close]);
      for (const { from, to } of kept) for (let i = from; i < to; i++) expect(isPut[i], JSON.stringify(text)).toBe(true);
      expect(body.replace(/\*/g, "")).toBe(text.replace(/\*/g, ""));
    }
    expect(found).toBeGreaterThan(1000);
  });
});
