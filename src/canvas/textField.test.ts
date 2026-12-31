import { act } from "react";
import { afterEach, expect, test } from "vitest";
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
  const clipboard = (type: string, text = "") => {
    const clipboardData = {
      files: [],
      getData: (kind: string) => (kind === "text/plain" ? text : ""),
      setData: (_: string, data: string) => (text = data),
      clearData: () => (text = ""),
    };
    send(Object.assign(new Event(type, { bubbles: true, cancelable: true, composed: true }), { clipboardData }));
    return text;
  };
  close = () => {
    opened.close();
    host.remove();
  };
  return {
    field,
    note: () => note,
    press: (key: string, ctrlKey = false) =>
      send(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true, composed: true })),
    write: (text: string) =>
      [...text].forEach((data) => send(new InputEvent("beforeinput", { inputType: "insertText", data, cancelable: true }))),
    clipboard,
    /** The lines as the page shows them. */
    lines: () => [...field.content.querySelectorAll<HTMLElement>(".cm-line")],
  };
}
let close = () => {};
afterEach(() => act(() => close()));

test("the page has the same elements as a closed note, and no signs", () => {
  const { lines } = open("# Büyük\n**kalın** *eğik* ~~yok~~\n- süt\n  - [x] ***ışık***\nson");
  const [heading, text, item, task] = lines();
  expect(lines().map((line) => line.textContent)).toEqual(["Büyük", "kalın eğik yok", "süt", "  ışık", "son"]);
  expect(heading!.className).toContain("text-heading is-h4");
  expect(["strong", "em", "s"].map((name) => text!.querySelector(name)?.textContent)).toEqual(["kalın", "eğik", "yok"]);
  expect(item!.querySelector(".text-bullet")).toBeTruthy();
  expect(item!.querySelector(".text-item-content")!.textContent).toBe("süt");
  expect(task!.className).toContain("text-item is-checked");
  expect(task!.querySelector<HTMLInputElement>("input.text-box")!.checked).toBe(true);
  expect(task!.querySelector("strong em, em strong")!.textContent).toBe("ışık");
});

test("a box can be ticked, and Ctrl+Z takes it back", () => {
  const text = open("- [ ] süt\n- [ ] **ekmek**");
  const boxes = () => text.lines().map((line) => line.querySelector<HTMLInputElement>("input")!);
  boxes()[1]!.click();
  expect(text.note()).toBe("- [ ] süt\n- [x] **ekmek**");
  expect(boxes().map((box) => box.checked)).toEqual([false, true]);
  boxes()[1]!.click();
  expect(text.note()).toBe("- [ ] süt\n- [ ] **ekmek**");
  text.press("z", true);
  text.press("z", true);
  expect(text.note()).toBe("- [ ] süt\n- [ ] **ekmek**");
});

test("typed signs turn into the format, and Ctrl+Z shows them again", () => {
  const text = open("");
  text.write("- **a**");
  expect(text.lines()[0]!.querySelector("strong")!.textContent).toBe("a");
  expect(text.lines()[0]!.textContent).toBe("a");
  text.press("z", true);
  expect(text.lines()[0]!.textContent).toBe("**a**");
  expect(text.note()).toBe("- **a**");
  text.press("y", true);
  expect(text.lines()[0]!.textContent).toBe("a");
});

test("copied text has its signs, and pasted signs give their formats", () => {
  const text = open("- **bir iki** üç");
  text.field.setSelectionRange(8, 11);
  expect(text.clipboard("copy")).toBe("**iki**");
  expect(text.clipboard("cut")).toBe("**iki**");
  expect(text.note()).toBe("- **bir**  üç");
  text.press("a", true);
  text.clipboard("paste", "~~x~~\ny");
  expect(text.note()).toBe("~~x~~\ny");
  expect(text.lines()[0]!.querySelector("s")!.textContent).toBe("x");
});

test("with nothing selected the clipboard stays as it is", () => {
  const text = open("süt");
  expect([text.clipboard("copy"), text.clipboard("cut"), text.note()]).toEqual(["", "", "süt"]);
});

test("a format without a text is not in the note, and nothing of it is seen", () => {
  const text = open("a ");
  format("bold");
  expect([text.field.value, text.note(), text.lines()[0]!.textContent]).toEqual(["a ****", "a ", "a "]);
  text.press("ArrowLeft");
  expect(text.field.value).toBe("a ");
});

test("three clicks select a line without its line break", () => {
  const text = open("bir iki\n- üç");
  text.field.setSelectionRange(0, 8);
  text.field.content.dispatchEvent(new MouseEvent("click", { detail: 3, bubbles: true }));
  expect([text.field.selectionStart, text.field.selectionEnd]).toEqual([0, 7]);
  text.write("x");
  expect(text.note()).toBe("x\n- üç");
});

test("the page shows what the text says, whatever is pressed", () => {
  let seed = 5;
  const next = (count: number) => (seed = (seed * 48271) % 2147483647) % count;
  const text = open("# **a** b\n- [ ] *c*");
  for (let key = 0; key < 600; key++) {
    const what = next(9);
    if (what < 3) text.write(["ş", " ", "b"][what]!);
    else if (what === 3) text.press("Enter");
    else if (what < 6) text.press(["Backspace", "Delete"][what - 4]!, next(4) === 0);
    else if (what === 6) format((["bold", "italic", "strike", "list", "check", "heading"] as const)[next(6)]!);
    else if (what === 7) text.press(["ArrowLeft", "ArrowRight"][next(2)]!);
    else text.press("z", true);
    const shown = text.lines().map((line) => line.textContent).join("\n");
    const letters = (text: string) => text.replace(/[^\p{L}\n]/gu, "");
    expect(letters(shown)).toBe(letters(text.field.value.replace(/\[ \]/g, "")));
    expect(shown).not.toMatch(/[*_~]/);
  }
});
