import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { App } from "../App";
import { textField } from "../test/textField";
import { addNote, startEditing, useApp, writeNote } from "../state/store";

const note = () => Object.values(useApp.getState().board.notes)[0]!;
const bar = () => screen.queryByRole("toolbar", { name: "Format" });
const button = (name: string) => screen.getByRole("button", { name });

function write(body: string, start = body.length, end = start) {
  render(<App />);
  act(() => {
    const id = addNote({ x: 300, y: 300 });
    writeNote(id, { body });
    startEditing(id, "body");
  });
  setSelection(start, end);
}

function setSelection(start: number, end = start) {
  textField().setSelectionRange(start, end);
  fireEvent(document, new Event("selectionchange"));
}

test("the bar is there only while the text of a note is being written", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.keyboard("n");
  expect(bar()).toBeNull();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(textField().host);
  expect(bar()).toBeTruthy();
  expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
  await user.click(screen.getByLabelText("Add a tag"));
  expect(bar()).toBeNull();
  await user.click(textField().content);
  expect(bar()).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(bar()).toBeNull();
  expect(screen.getByRole("toolbar", { name: "Selection" })).toBeTruthy();
});

test.each([
  ["Bold", "bir **iki** üç"],
  ["Italic", "bir *iki* üç"],
  ["Strikethrough", "bir ~~iki~~ üç"],
  ["Heading", "# bir iki üç"],
  ["List", "- bir iki üç"],
  ["Checklist", "- [ ] bir iki üç"],
])("%s: a click gives the format, and a second one takes it away", async (name, formatted) => {
  const user = userEvent.setup();
  write("bir iki üç", 4, 7);
  expect(button(name).getAttribute("aria-pressed")).toBe("false");
  expect(button(name).title).toContain(name);
  await user.click(button(name));
  expect(note().body).toBe(formatted);
  expect(button(name).getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(textField().host);
  const { value, selectionStart, selectionEnd } = textField();
  expect(value.slice(selectionStart, selectionEnd)).toBe("iki");
  await user.click(button(name));
  expect(note().body).toBe("bir iki üç");
  expect(useApp.getState().editing).toBeTruthy();
});

test("the bar shows the formats at the cursor", () => {
  write("- **bir** iki");
  const pressed = () =>
    screen.getAllByRole("button", { pressed: true }).map((element) => element.getAttribute("aria-label"));
  expect(pressed()).toEqual(["List"]);
  act(() => setSelection(6));
  expect(pressed()).toEqual(["Bold", "List"]);
});

test("Ctrl+B and Ctrl+I work on the text, also with the Turkish ı, and nowhere else", async () => {
  const user = userEvent.setup();
  write("ışık");
  await user.keyboard("{Control>}b{/Control}");
  expect(note().body).toBe("**ışık**");
  await user.keyboard("{Control>}ı{/Control}");
  expect(note().body).toBe("***ışık***");
  // AltGr counts as Ctrl and Alt and types a letter.
  fireEvent.keyDown(textField().content, { key: "i", ctrlKey: true, altKey: true });
  expect(note().body).toBe("***ışık***");
  await user.click(screen.getByLabelText("Title"));
  await user.keyboard("{Control>}b{/Control}");
  expect(note()).toMatchObject({ title: "", body: "***ışık***" });
});

test("Ctrl+B begins and ends bold while typing, and the bar shows it", async () => {
  const user = userEvent.setup();
  write("");
  const isBold = () => {
    fireEvent(document, new Event("selectionchange"));
    return button("Bold").getAttribute("aria-pressed") === "true";
  };
  await user.keyboard("bir {Control>}b{/Control}");
  expect(isBold()).toBe(true);
  await user.keyboard("iki üç");
  expect(isBold()).toBe(true);
  await user.keyboard("{Control>}b{/Control}");
  expect(note().body).toBe("bir **iki üç**");
  expect(isBold()).toBe(false);
  await user.keyboard(" son");
  expect(note().body).toBe("bir **iki üç** son");
  // Nothing typed: the signs go again.
  await user.keyboard(" {Control>}bb{/Control}");
  expect(note().body).toBe("bir **iki üç** son ");
});

test("Enter goes on with a list and ends it in an empty item", async () => {
  const user = userEvent.setup();
  write("");
  await user.keyboard("- [[ ] süt{Enter}ekmek{Enter}{Enter}son{Enter}satır");
  expect(note().body).toBe("- [ ] süt\n- [ ] ekmek\nson\nsatır");
});

test("an input method is left alone", async () => {
  const user = userEvent.setup();
  write("- süt");
  const enter = createEvent.keyDown(textField().content, { key: "Enter", isComposing: true });
  fireEvent(textField().content, enter);
  expect(enter.defaultPrevented).toBe(false);
  fireEvent.compositionStart(textField().content);
  await user.click(button("Bold"));
  expect(note().body).toBe("- süt");
  fireEvent.compositionEnd(textField().content);
  await user.click(button("Bold"));
  expect(note().body).toBe("- **süt**");
});

test("the canvas makes room for the bar only when no second click can come any more", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const matches = vi.spyOn(document, "querySelector");
  try {
    localStorage.setItem("viewport", JSON.stringify({ x: 0, y: 0, zoom: 1 }));
    render(<App />);
    // The note ends at 790 and the bar begins at 736.
    act(() => startEditing(addNote({ x: 300, y: 690 }), "title"));
    const view = () => document.querySelector<HTMLElement>(".react-flow__viewport")!.style.transform;
    const before = view();
    const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
    // jsdom does not know which element the mouse button is held on.
    const find = Document.prototype.querySelector;
    matches.mockImplementation((selector: string) =>
      find.call(document, selector === '[data-field="body"]:active' ? '[data-field="body"]' : selector),
    );
    fireEvent.pointerDown(textField().content);
    act(() => textField().view.focus());
    fireEvent.pointerUp(textField().content);
    pass(300);
    expect(view()).toBe(before);
    // The second click may take its time.
    fireEvent.pointerDown(textField().content);
    pass(1000);
    expect(view()).toBe(before);
    fireEvent.pointerUp(textField().content);
    pass(499);
    expect(view()).toBe(before);
    pass(1);
    expect(view()).not.toBe(before);
    const after = view();
    fireEvent.pointerDown(textField().content);
    fireEvent.pointerUp(textField().content);
    pass(1000);
    expect(view()).toBe(after);
  } finally {
    matches.mockRestore();
    vi.useRealTimers();
  }
});

test("on the canvas, Undo takes back what the bar did like typed text", async () => {
  const user = userEvent.setup();
  write("süt");
  await user.click(button("List"));
  await user.keyboard("{Escape}{Control>}z{/Control}");
  expect(note().body).toBe("");
  await user.keyboard("{Control>}y{/Control}");
  expect(note().body).toBe("- süt");
});
