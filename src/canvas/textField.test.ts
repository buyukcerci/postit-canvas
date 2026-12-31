import { expect, test } from "vitest";
import { readBody, type Span } from "../board/markup";
import { emptySignsAt } from "../board/markupEdits";
import { textField } from "../test/textField";
import { format, openField } from "./textField";

/** An open text field as in a note. The keys go the same way as those of the browser. */
function open(body: string) {
  const host = document.createElement("div");
  host.dataset.field = "body";
  document.body.append(host);
  let note = body;
  const opened = openField(host, body, (body) => (note = body));
  opened.focus();
  opened.putCursor(Infinity);
  const field = textField();
  const send = (event: Event) => !field.content.dispatchEvent(event);
  const press = (key: string, ctrlKey = false) =>
    send(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true, composed: true }));
  const select = (from: number, to: number) => field.setSelectionRange(from, to);
  return {
    field,
    note: () => note,
    press,
    write: (data: string) => {
      if (data) send(new InputEvent("beforeinput", { inputType: "insertText", data, cancelable: true }));
      else field.view.dispatch(field.view.state.replaceSelection(""));
    },
    deleteWord: () => press("Backspace", true),
    select,
    undo: () => press("z", true),
    redo: () => press("y", true),
    close: () => {
      opened.close();
      host.remove();
    },
  };
}

test("typed stars are not taken for signs of the app after Ctrl+Z", () => {
  const text = open("a ");
  format("bold");
  expect([text.field.value, text.note()]).toEqual(["a ****", "a "]);
  text.undo();
  for (let star = 0; star < 4; star++) text.write("*");
  text.select(6, 6);
  text.write("x");
  text.undo();
  expect([text.field.value, text.note()]).toEqual(["a ****", "a ****"]);
  text.close();
});

test("the signs go also when the text between them is deleted word by word", () => {
  const text = open("**one two**");
  text.select(9, 9);
  text.deleteWord();
  // The space keeps the signs from being bold now.
  expect(text.note()).toBe("**one **");
  text.deleteWord();
  expect([text.field.value, text.note()]).toEqual(["****", ""]);
  text.close();
});

test.each<[string, (text: ReturnType<typeof open>) => void, string, string]>([
  ["**bold**", (text) => { text.select(2, 8); text.write("new**"); }, "**new**", "typed over"],
  ["**bold**", (text) => { text.select(0, 6); text.write("new"); }, "new**", "typed over"],
  ["**bold**", (text) => { text.select(2, 8); text.press("Delete"); text.write("new**"); }, "**new**", "deleted first"],
  ["", (text) => { text.write("**"); text.select(2, 2); text.write("bold**"); text.undo(); text.write("new**"); }, "**new**", "taken back first"],
  ["*a*", (text) => { text.select(1, 3); text.press("Delete"); text.write(" item"); }, "* item", "deleted first"],
])("the other sign of %j stays in the note", (body, act, wanted) => {
  const text = open(body);
  act(text);
  expect([text.field.value, text.note()]).toEqual([wanted, wanted]);
  text.close();
});

/** Whether a text is another one without some empty pairs. This looks only at the two texts. */
function lacksOnlyEmptyPairs(whole: string, rest: string, sign: RegExp): boolean {
  const seen = new Set<string>();
  const isFrom = (at: number, to: number): boolean => {
    if (at === whole.length) return to === rest.length;
    const key = `${at} ${to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    if (whole[at] === rest[to] && isFrom(at + 1, to + 1)) return true;
    const run = /^[*_~]*/.exec(whole.slice(at))![0];
    for (let half = 1; 2 * half <= run.length; half++) {
      const [open, close] = [run.slice(0, half), run.slice(half, 2 * half)];
      if (sign.test(open) && close === [...open].reverse().join("") && isFrom(at + 2 * half, to)) return true;
    }
    return false;
  };
  return isFrom(0, 0);
}

test("the check of the empty pairs finds every sign that is left out alone", () => {
  const two = /^(\*\*|~~)+$/;
  expect(lacksOnlyEmptyPairs("a **~~~~** b", "a  b", two)).toBe(true);
  expect(lacksOnlyEmptyPairs("**a** ****", "**a** ", two)).toBe(true);
  for (const rest of ["new**", "**new", "new"]) expect(lacksOnlyEmptyPairs("**new**", rest, two)).toBe(false);
  expect(lacksOnlyEmptyPairs("** **", " ", two)).toBe(false);
});

/**
 * How many sequences of keys the next test tries, and the numbers that they start from. After a
 * change in textField.ts, try many more by hand, for example in Git Bash:
 * VITE_SEQUENCES=3000 VITE_SEEDS=7,8,9 npx vitest run src/canvas/textField.test.ts --testTimeout=600000
 */
const SEQUENCES = Number(import.meta.env.VITE_SEQUENCES ?? 200);
const SEEDS = String(import.meta.env.VITE_SEEDS ?? "7").split(",").map(Number);

test.each(SEEDS)("whatever is pressed, only whole empty pairs are left out of the note, and no letter is lost (%i)", (first) => {
  let seed = first;
  const next = (count: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % count;
  };
  const letters = (text: string) => text.replace(/[^\p{L}]/gu, "");
  /** Whether the note shows a sign, as with a space right behind the first one. */
  const showsSign = (body: string) => {
    const shown = (spans: Span[]): string => spans.map((span) => (typeof span === "string" ? span : shown(span.content))).join("");
    return readBody(body).some((block) => (block.kind === "list" ? block.items : [block]).some(({ content }) => /[*_~]/.test(shown(content))));
  };
  const count = { keys: 0, wild: 0, empty: 0, reopened: 0 };
  for (let run = 0; run < SEQUENCES; run++) {
    let text = open(["", "", "- ", "- [ ] ", "# "][next(5)]!);
    // In every second run the signs are also selected, typed, pasted and deleted by hand.
    const isWild = run % 2 === 1;
    // One "**" that is left out could also be an empty pair of italic. A single "~" is never a
    // sign, so in half of the runs, with this format alone, the check finds every such mistake.
    const hasStars = run % 4 > 1;
    const story: { what: number; now: string; note: string }[] = [];
    // The story is told only when something is wrong, because that takes most of the time.
    const check = (isRight: boolean, rule: string) => {
      if (isRight) return;
      const told = story.map(({ what, now, note }) => `${what}: ${JSON.stringify(now)} -> ${JSON.stringify(note)}`);
      expect.fail([rule, ...told].join("\n"));
    };
    for (let key = 0; key < 25; key++) {
      const { field } = text;
      const { value: before, selectionStart: from, selectionEnd: to } = field;
      const what = next(isWild ? 20 : 16);
      let isDeleted = false;
      // What becomes of signs that are no format is not the question here.
      if (!isWild && ((what > 3 && what < 8) || what === 15) && showsSign(text.note())) continue;
      // Right beside empty signs, more of them only pile up.
      const isBetween = emptySignsAt({ text: before, start: from, end: from });
      if (!isWild && what > 4 && what < 8 && text.note() !== before && !isBetween) continue;
      const isInSign = /[*_~]$/.test(before.slice(0, from)) && /^[*_~]/.test(before.slice(from));
      if (!isWild && what < 4 && from === to && isInSign && !isBetween) continue;
      if (what < 4) text.write(["a", "ş", " ", "bir iki"][what]!);
      else if (what === 4) text.press("Enter");
      else if (what === 5) format(hasStars ? "bold" : "strike");
      else if (what === 6) format(hasStars ? "italic" : "strike");
      else if (what === 7) format("strike");
      else if (what === 8) text.undo();
      else if (what === 9) text.redo();
      else if (what < 13) {
        isDeleted = true;
        if (what === 10) text.press("Backspace");
        else if (what === 11) text.press("Delete");
        else text.deleteWord();
      } else if (what === 13) {
        // A double click on a word.
        const words = [...before.matchAll(/\p{L}+/gu)];
        const word = words[next(words.length || 1)];
        if (word) text.select(word.index, word.index + word[0].length);
      } else if (what === 14) {
        let place = next(before.length + 1);
        // A letter in the middle of a sign would tear it apart by hand.
        while (!isWild && /[*_~]/.test(before[place - 1] ?? "") && /[*_~]/.test(before[place] ?? "")) place++;
        text.select(place, place);
      } else if (what === 16 || what === 17) {
        text.select(...([next(before.length + 1), next(before.length + 1)].sort((a, b) => a - b) as [number, number]));
      } else if (what === 18) {
        const signs = hasStars ? ["*", "**new", "new**", "***"] : ["~~", "~~new", "new~~", "~"];
        text.write(signs[next(4)]!);
      } else if (what === 19) {
        // Cut.
        if (from !== to) text.write("");
      } else {
        text.close();
        text = open(text.note());
        count.reopened++;
      }
      const now = text.field.value;
      story.push({ what, now, note: text.note() });
      check(letters(text.note()) === letters(now), "The note has all letters of the field.");
      const pair = hasStars ? /^(\*{1,3}|_|~~)+$/ : /^(~~)+$/;
      check(lacksOnlyEmptyPairs(now, text.note(), pair), "Only whole empty pairs are left out.");
      if (text.note() !== now) count.empty++;
      count.keys++;
      if (from === to && what > 3 && (what < 8 || (what > 12 && what < 18))) check(letters(now) === letters(before), "The key takes no letter.");
      if (isWild) {
        count.wild++;
        continue;
      }
      // Half of a pair is left, and nobody can say any more what the user wants with it.
      const signs = (value: string) => value.replace(/[^*_~]/g, "").length;
      if (isDeleted && signs(now) < signs(before)) break;
      // All signs are from the app here, so none may be alone in a line or be there twice in a row.
      for (const line of text.note().split("\n")) {
        const rest = line.replace(/^\s*(- (\[ \] )?|#+ )/, "");
        check(!/^\s*[*_~]+\s*$/.test(rest), "No line has only signs.");
        for (const [, run] of rest.matchAll(/(?<!\S)([*_~]{4,})(?!\S)/g)) {
          check(run !== [...run!].reverse().join(""), "No empty signs are in the note.");
        }
      }
    }
    text.close();
  }
  expect(count.keys).toBeGreaterThan(SEQUENCES * 12);
  expect(count.wild).toBeGreaterThan(SEQUENCES * 8);
  expect(count.empty).toBeGreaterThan(SEQUENCES);
  expect(count.reopened).toBeGreaterThan(SEQUENCES / 2);
});
