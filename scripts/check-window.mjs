// Clicks through the app in its real window, for what the tests in jsdom cannot see.
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { drawPicture, gif, giveFiles } from "./pictures.mjs";
import { findExe, makeDataDir, removeDataDir, startAgain, startApp } from "./real-app.mjs";

// Windows remembers the last folder of a file window by the name of the program.
// Under another name the check changes nothing for an installed app.
const exeDir = mkdtempSync(join(tmpdir(), "postit-canvas-check-"));
const exe = join(exeDir, "postit-canvas-check.exe");
copyFileSync(findExe("debug"), exe);
const hidden = !process.argv.includes("--visible");
const checks = [];
const check = (name, run) => checks.push({ name, run });

const note = (page, title) => page.locator(".note", { hasText: title });

/**
 * Clicks on the tray icon. Windows has the icon only on the desktop of the user,
 * and the app ignores a click on an icon that is not there, so out of sight
 * "Open" in its menu has to do. Both show the window in the same way.
 */
const clickIcon = (app) => app.windowMessage(hidden ? "choose-open" : "click-icon");

/** The page may need a moment, but then the number has to stay right. */
async function expectCount(page, selector, count) {
  const elements = page.locator(selector);
  for (let wait = 0; wait < 1000 && (await elements.count()) !== count; wait += 50) {
    await page.waitForTimeout(50);
  }
  await page.waitForTimeout(100);
  assert.equal(await elements.count(), count, selector);
}

/** The text field of the open note, with the names that a normal text field has. The signs in it are hidden. */
function textField(page) {
  const content = page.getByLabel("Text", { exact: true });
  const handle = () =>
    content.evaluateHandle((content) => {
      const view = content.cmTile.root.view;
      const { scrollDOM } = view;
      return {
        view,
        get value() {
          return view.state.doc.toString();
        },
        set value(insert) {
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor: insert.length } });
        },
        get selectionStart() {
          return view.state.selection.main.from;
        },
        get selectionEnd() {
          return view.state.selection.main.to;
        },
        setSelectionRange: (anchor, head) => view.dispatch({ selection: { anchor, head }, userEvent: "select" }),
        get scrollTop() {
          return scrollDOM.scrollTop;
        },
        set scrollTop(top) {
          scrollDOM.scrollTop = top;
        },
        scrollHeight: scrollDOM.scrollHeight,
        clientHeight: scrollDOM.clientHeight,
      };
    });
  const evaluate = async (run, arg) => (await handle()).evaluate(run, arg);
  return {
    evaluate,
    inputValue: () => evaluate((field) => field.value),
    fill: (text) => evaluate((field, text) => void (field.value = text), text),
    /** What the field shows, without the hidden signs. */
    seen: () => content.evaluate((content) => [...content.querySelectorAll(".cm-line")].map((line) => line.textContent).join("\n")),
    click: () => content.click(),
    boundingBox: () => content.boundingBox(),
  };
}

async function addNoteAt(page, x, y, text) {
  await page.mouse.dblclick(x, y);
  await page.keyboard.type(text);
  await page.keyboard.press("Escape");
}

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Gets over the threshold that tells a drag from a click.
  await page.mouse.move(from.x + 2, from.y);
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(100);
}

/** Where to take hold of the dot on a side of a note. */
async function dotOf(page, title, side) {
  const dots = note(page, title).locator("..").locator(`.react-flow__handle-${side}`);
  // The real mouse of the computer can take the hover away, so try more than once.
  for (let attempt = 0; attempt < 10 && !(await dots.count()); attempt++) {
    await page.mouse.move(600, 740);
    await note(page, title).hover();
    await page.waitForTimeout(50);
  }
  const dot = await dots.boundingBox();
  return { x: dot.x + 5, y: dot.y + 5 };
}

/** Pulls an arrow out of a side of a note, the right one if none is given. */
async function dragDot(page, title, to, side = "right") {
  await drag(page, await dotOf(page, title, side), to);
}

/** Where the only arrow is in the window, from 0 at its start to 1 at its end. */
function placeOnArrow(page, share) {
  return page.locator(".arrow-target").evaluate((line, share) => {
    const place = line.getPointAtLength(line.getTotalLength() * share);
    const { x, y } = place.matrixTransform(line.getScreenCTM());
    return { x, y };
  }, share);
}

check("notes can be made, dragged, looked around and deleted", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 450, 300, "Groceries\nMilk\nEggs");
  await addNoteAt(page, 700, 300, "Second");

  const before = await note(page, "Second").boundingBox();
  await drag(page, { x: 700, y: 300 }, { x: 760, y: 420 });
  const after = await note(page, "Second").boundingBox();
  assert.ok(Math.abs(after.x - before.x - 60) < 3 && Math.abs(after.y - before.y - 120) < 3);

  // Dragging the canvas moves both notes on the screen.
  const still = await note(page, "Groceries").boundingBox();
  await drag(page, { x: 400, y: 600 }, { x: 460, y: 640 });
  const panned = await note(page, "Groceries").boundingBox();
  assert.ok(Math.abs(panned.x - still.x - 60) < 3 && Math.abs(panned.y - still.y - 40) < 3);

  await page.mouse.move(600, 650);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  assert.ok((await note(page, "Groceries").boundingBox()).width < 235, "the wheel zooms out");

  await note(page, "Second").click();
  await page.keyboard.press("Delete");
  await expectCount(page, ".note", 1);
});

check("a new note can be written even when the view is full", async ({ open, dataDir }) => {
  for (const collapsed of [false, true]) {
    // A group of 4 x 3 notes around the middle of the view.
    const notes = Array.from({ length: 12 }, (_, index) => ({
      id: `note-${index}`,
      x: -80 + (index % 4) * 290,
      y: 46 + Math.floor(index / 4) * 230,
      title: `Old ${index}`,
      body: "",
      tags: [],
      groupId: "group",
      createdAt: 1,
      updatedAt: 1,
    }));
    const groups = [{ id: "group", name: "Full", collapsed }];
    const board = { version: 1, notes, groups, arrows: [], deleted: [] };
    writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
    const { page, close } = await open();
    await page.evaluate(() => localStorage.removeItem("viewport"));
    await page.reload();
    await page.locator(".group").waitFor();

    await page.keyboard.press("n");
    await page.keyboard.type("nice");
    assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "nice");
    const box = await page.locator(".note.is-editing").boundingBox();
    const canvas = await page.locator(".canvas").boundingBox();
    assert.ok(box.x >= canvas.x && box.x + box.width <= canvas.x + canvas.width);
    assert.ok(box.y >= canvas.y && box.y + box.height <= canvas.y + canvas.height);
    await close();
  }
});

check("Enter opens the selected note even when it was moved out of the view", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 450, 300, "Away");
  for (let i = 0; i < 2; i++) await drag(page, { x: 1100, y: 650 }, { x: 400, y: 650 });
  await expectCount(page, ".note", 0);
  await page.keyboard.press("Enter");
  await page.keyboard.type(" and back");
  assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Away and back");
});

check("a note is written with the format buttons, and shows the finished look", async ({ open }) => {
  const { page } = await open();
  const bar = page.getByRole("toolbar", { name: "Format" });
  const button = (name) => bar.getByRole("button", { name, exact: true });
  const text = textField(page);
  const selection = () =>
    text.evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd));
  const box = (selector) => page.locator(selector).boundingBox();

  // In the smallest window and at its lower edge, where the bar would cover the note.
  await page.setViewportSize({ width: 640, height: 480 });
  await page.mouse.dblclick(500, 460);
  await page.keyboard.type("Plan");
  assert.equal(await bar.count(), 0);
  const field = await text.boundingBox();
  await page.mouse.click(field.x + 40, field.y + 10);
  await bar.waitFor();
  // The canvas makes room, but not before a second click has met what the first one met.
  const before = await box(".note");
  await page.waitForTimeout(200);
  await page.mouse.click(field.x + 40, field.y + 10);
  assert.deepEqual(await box(".note"), before);
  await page.waitForFunction((y) => document.querySelector(".note").getBoundingClientRect().y < y, before.y);
  const place = await box(".format-bar");
  assert.ok(place.y >= (await box(".note")).y + (await box(".note")).height, "the note is above the bar");
  assert.ok(place.x + place.width <= (await box(".react-flow__controls")).x, "the zoom buttons are free");
  assert.ok(place.x >= (await box(".canvas")).x);

  await page.keyboard.type("şu ışık");
  await page.keyboard.press("Shift+Home");
  await button("Bold").click();
  assert.equal(await text.inputValue(), "**şu ışık**");
  assert.equal(await selection(), "şu ışık");
  // The bar hears of a change a moment after the text field has it.
  const expectBold = (isOn) => bar.locator(`[aria-label="Bold"][aria-pressed="${isOn}"]`).waitFor();
  await expectBold(true);
  await page.keyboard.press("Control+i");
  assert.equal(await text.inputValue(), "***şu ışık***");
  // The text field itself takes back one click after the other.
  for (const before of ["**şu ışık**", "şu ışık"]) {
    await page.keyboard.press("Control+z");
    assert.equal(await text.inputValue(), before);
  }
  await page.keyboard.press("Control+y");
  assert.equal(await text.inputValue(), "**şu ışık**");

  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+b");
  await button("Checklist").click();
  await page.keyboard.type("süt");
  await page.keyboard.press("Enter");
  assert.equal(await text.inputValue(), "**şu ışık**\n- [ ] süt\n- [ ] ");
  await page.keyboard.press("Enter");
  assert.equal(await text.inputValue(), "**şu ışık**\n- [ ] süt\n");
  await page.keyboard.press("Control+z");
  assert.equal(await text.inputValue(), "**şu ışık**\n- [ ] süt\n- [ ] ");
  await page.keyboard.press("Control+y");

  // Ctrl+B ends the bold, and italic goes on after Enter. Ctrl+Z takes that back at once.
  await page.keyboard.press("Control+b");
  await page.keyboard.type("koyu");
  await page.keyboard.press("Control+b");
  await expectBold(false);
  await page.keyboard.type(" ince ");
  assert.match(await text.inputValue(), /\n\*\*koyu\*\* ince $/);
  await button("Italic").click();
  await page.keyboard.type("son");
  await page.keyboard.press("Enter");
  assert.match(await text.inputValue(), / ince \*son\*\n\*\*$/);
  await page.keyboard.press("Control+z");
  assert.match(await text.inputValue(), / ince \*son\*$/);
  // A second Enter ends it.
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.match(await text.inputValue(), / ince \*son\*\n\n$/);

  // Italic with quotes, and Enter in an empty format that is in another one.
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Control+i");
  await page.keyboard.type('"merhaba"');
  await page.keyboard.press("Control+i");
  await page.keyboard.type(" son ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("a ");
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Enter");
  assert.match(await text.inputValue(), /\n\*"merhaba"\* son \*\*a\*\* \n\*\*\*\*$/);
  // One step takes back all of the Enter.
  await page.keyboard.press("Control+z");
  assert.match(await text.inputValue(), / son \*\*a \*\*\*\*$/);
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");

  // A long text goes along with the cursor, and stays where it is when a button is clicked.
  for (let line = 0; line < 12; line++) await page.keyboard.type(`line ${line}\n`);
  assert.ok(await text.evaluate((field) => field.scrollTop + field.clientHeight > field.scrollHeight - 5));
  await text.evaluate((field) => (field.scrollTop = 30));
  await button("Heading").click();
  assert.equal(await text.evaluate((field) => field.scrollTop), 30);

  await page.keyboard.press("Escape");
  await expectCount(page, ".format-bar", 0);
  assert.equal(await page.locator(".note strong").first().innerText(), "şu ışık");
  assert.equal(await page.locator(".note li").innerText(), "süt");
});

/** Where every character is that can be seen, and the boxes and bullets, from the corner of the note. */
const placesIn = (page, selector) =>
  page.locator(selector).evaluate((body) => {
    const root = body.shadowRoot?.querySelector(".cm-content") ?? body;
    const places = [];
    const corner = body.closest(".note").getBoundingClientRect();
    const add = (name, { x, y, width, height }) => places.push([name, x - corner.x, y - corner.y, width, height].map((value) => (typeof value === "number" ? Math.round(value * 4) / 4 : value)).join(" "));
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (walk.nextNode()) {
      const { data } = walk.currentNode;
      for (let at = 0; at < data.length; at++) {
        if (/\s/.test(data[at])) continue;
        range.setStart(walk.currentNode, at);
        range.setEnd(walk.currentNode, at + 1);
        add(data[at], range.getBoundingClientRect());
      }
    }
    for (const sign of root.querySelectorAll(".text-box, .text-bullet")) add(sign.className.split(" ")[0], sign.getBoundingClientRect());
    return places;
  });

check("nothing moves when a note is opened or closed", async ({ open, dataDir }) => {
  const item = { y: 200, tags: [], groupId: null, createdAt: 1, updatedAt: 1 };
  const bodies = [
    "# Büyük başlık that is long enough for two lines\n## Orta **kalın**\n### Küçük\nplain **bold and *both* of them** ~~yok~~ and _more_ text",
    "- süt\n- **a long item with bold text** that goes on in the next line\n  - [ ] ekmek\n\t- [x] *ışık* ~~that is~~ done and quite long too\n- \n\n\nson  \n",
    "averyveryverylongword**withboldinthemiddle**ofitthathastobreaksomewhere *.jpg 2**3 a\tb\n" + "**x** *y* ~~z~~ ".repeat(20),
  ];
  const notes = bodies.map((body, index) => ({ ...item, id: "n" + index, x: 100 + index * 280, title: "Note " + index, body }));
  writeFileSync(join(dataDir, "board.json"), JSON.stringify({ version: 1, notes, groups: [], arrows: [], deleted: [] }));
  const { page } = await open();
  await note(page, "Note 0").waitFor();
  for (const look of ["light", "dark"]) {
    for (const zoom of ["Control+0", "Control+=", "Control+-"]) {
      await page.mouse.click(600, 700);
      if (zoom !== "Control+0") for (let press = 0; press < 2; press++) await page.keyboard.press(zoom);
      else await page.keyboard.press(zoom);
      await page.waitForTimeout(500);
      for (let index = 0; index < notes.length; index++) {
        const body = `.react-flow__node[data-id="n${index}"] .note-body`;
        const { x, y } = await page.locator(body).boundingBox();
        // A selected note with a long text has a scroll bar.
        await page.mouse.click(x + 30, y + 30);
        await page.waitForTimeout(600);
        const closed = await placesIn(page, body);
        await page.mouse.dblclick(x + 30, y + 30);
        await page.locator(`${body}[data-field]`).waitFor();
        assert.deepEqual(await placesIn(page, body), closed, `note ${index} at ${zoom} in the ${look} look`);
        assert.equal(await textField(page).inputValue(), bodies[index]);
        await page.keyboard.press("Escape");
        await page.waitForTimeout(50);
        assert.deepEqual(await placesIn(page, body), closed);
      }
      await page.keyboard.press("Control+0");
    }
    await page.evaluate(() => (document.documentElement.dataset.look = "dark"));
  }
});

check("a double click shows the signs of one format, and they go with the cursor", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  const body = "- a **bold text** and *more*\nlast word";
  await text.fill(body);
  assert.equal(await text.inputValue(), body);
  assert.equal(await text.seen(), "a bold text and more\nlast word");
  await page.keyboard.press("Escape");

  /** The middle of a word on the page, in the open or the closed note. */
  const middleOf = (word) =>
    page.locator(".note-body").evaluate((body, word) => {
      const walk = document.createTreeWalker(body.shadowRoot ?? body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      while (walk.nextNode()) {
        const at = walk.currentNode.data.indexOf(word);
        if (at < 0) continue;
        range.setStart(walk.currentNode, at);
        range.setEnd(walk.currentNode, at + word.length);
        const { x, y, width, height } = range.getBoundingClientRect();
        return [x + width / 2, y + height / 2];
      }
    }, word);
  const selected = () => text.evaluate((field) => field.value.slice(field.selectionStart, field.selectionEnd));

  // The double click that opens the note only puts the cursor there.
  await page.mouse.dblclick(...(await middleOf("text")));
  assert.equal(await text.seen(), "a bold text and more\nlast word");
  const cursor = await text.evaluate((field) => field.selectionStart);
  assert.ok(Math.abs(cursor - body.indexOf("text") - 2) <= 1, `the cursor is at ${cursor}`);
  await page.waitForTimeout(700);
  await page.mouse.dblclick(...(await middleOf("bold")));
  assert.equal(await text.seen(), "a **bold text** and more\nlast word");
  assert.equal(await selected(), "bold");
  // In the field with the signs the arrows work as in any text.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type("er");
  assert.equal(await text.seen(), "a **bolder text** and more\nlast word");
  await page.waitForTimeout(700);
  await page.mouse.click(...(await middleOf("last")));
  assert.equal(await text.seen(), "a bolder text and more\nlast word");
  await page.waitForTimeout(700);
  await page.mouse.dblclick(...(await middleOf("and")));
  assert.equal(await text.seen(), "- a bolder text and more\nlast word");
  await page.keyboard.press("ArrowDown");
  assert.equal(await text.seen(), "a bolder text and more\nlast word");
});

check("input methods, AltGr and dead keys write as they should in formatted text", async ({ open }) => {
  const { page } = await open();
  const cdp = await page.context().newCDPSession(page);
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  const compose = async (...steps) => {
    for (const step of steps) {
      await cdp.send("Input.imeSetComposition", { text: step, selectionStart: step.length, selectionEnd: step.length });
      await page.waitForTimeout(30);
    }
    await cdp.send("Input.insertText", { text: steps.at(-1) });
    await page.waitForTimeout(60);
  };
  await page.keyboard.type("a ");
  await page.keyboard.press("Control+b");
  await compose("に", "にほ", "日本");
  assert.equal(await text.inputValue(), "a **日本**");
  await page.keyboard.type("x");
  await page.keyboard.press("ArrowLeft");
  await compose("ı", "ığ");
  assert.equal(await text.inputValue(), "a **日本ığx**");
  assert.equal(await text.seen(), "a 日本ığx");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- ");
  await compose("^", "ê");
  assert.equal(await text.inputValue(), "a **日本ığx**\n\n- ê");

  // With AltGr Windows reports Ctrl and Alt.
  for (const [key, code] of [["#", "Digit3"], ["€", "KeyE"], ["*", "KeyB"], ["i", "KeyI"], ["İ", "Quote"], ["ı", "KeyI"]]) {
    const modifiers = /[#€*]/.test(key) ? 3 : 0;
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, modifiers, text: key, unmodifiedText: key });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
  }
  assert.equal(await text.inputValue(), "a **日本ığx**\n\n- ê#€*iİı");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".note strong").innerText(), "日本ığx");
});

check("a box can be ticked while the note is written", async ({ open, dataDir }) => {
  const { page, close } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  await page.keyboard.type("- [ ] süt");
  await page.keyboard.press("Enter");
  await page.keyboard.type("ekmek");
  const box = await page.locator(".text-box").first().boundingBox();
  await page.mouse.click(box.x + 7, box.y + 7);
  assert.equal(await text.inputValue(), "- [x] süt\n- [ ] ekmek");
  // The cursor stays where it was.
  await page.keyboard.type("!");
  assert.equal(await text.inputValue(), "- [x] süt\n- [ ] ekmek!");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  assert.equal(await text.inputValue(), "- [ ] süt\n- [ ] ekmek");
  await page.keyboard.press("Control+y");
  await close();
  assert.equal(JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8")).notes[0].body, "- [x] süt\n- [ ] ekmek");
});

check("the arrow keys go up and down over hidden signs, and Home and End to the ends of the line", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  await page.keyboard.type("# Head\n- **one**\n*two* x");
  // After the heading a new line is plain, and after an item comes the next one.
  assert.equal(await text.inputValue(), "# Head\n- **one**\n- *two* x");
  await page.keyboard.press("Home");
  await page.keyboard.type("A");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("B");
  await page.keyboard.press("Home");
  await page.keyboard.type("C");
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("D");
  assert.equal(await text.inputValue(), "# DHead\n- **ConeB**\n- *Atwo* x");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.field), "tags");
});

check("Enter in the middle of formatted text keeps both lines formatted, and one Ctrl+Z takes it back", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  await page.keyboard.type("- **bir *iki üç***");
  for (let step = 0; step < 2; step++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  const broken = "- **bir *iki*** \n- ***üç***";
  assert.equal(await text.inputValue(), broken);
  assert.equal(await text.evaluate((field) => field.selectionStart), broken.length - 5);
  await page.keyboard.press("Control+z");
  assert.equal(await text.inputValue(), "- **bir *iki üç***");
  await page.keyboard.press("Control+y");
  assert.equal(await text.inputValue(), broken);
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.locator(".note li strong").allInnerTexts(), ["bir iki", "üç"]);
  assert.deepEqual(await page.locator(".note li em").allInnerTexts(), ["iki", "üç"]);
});

check("bold goes on after Enter, a second Enter ends it, and no empty signs stay in the note", async ({ open, dataDir }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  const value = () => text.inputValue();
  await text.click();
  await page.keyboard.press("Control+b");
  await page.keyboard.type("first line");
  await page.keyboard.press("Enter");
  assert.equal(await value(), "**first line**\n****");
  await page.keyboard.press("Backspace");
  assert.equal(await value(), "**first line**");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second line");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("plain");
  assert.equal(await value(), "**first line**\n**second line**\n\nplain");

  // Written first and made bold then.
  await page.keyboard.press("Control+a");
  await page.keyboard.type("first line");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.type("second line");
  assert.equal(await value(), "**first line**\n**second line**");
  await page.keyboard.press("Escape");
  assert.deepEqual(await page.locator(".note strong").allInnerTexts(), ["first line", "second line"]);

  // Empty signs come and go with Ctrl+Z and Ctrl+Y, and are gone when the note is closed.
  await page.keyboard.press("Enter");
  await text.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("a ");
  await page.keyboard.press("Control+b");
  assert.equal(await value(), "a ****");
  await page.keyboard.press("Control+z");
  assert.equal(await value(), "a ");
  await page.keyboard.press("Control+y");
  assert.equal(await value(), "a ****");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".note-body").innerText(), "a ");
  await page.waitForFunction(() => !document.querySelector('[data-field="body"]'));
  await page.waitForTimeout(1500);
  const saved = JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8"));
  assert.equal(saved.notes[0].body, "a ");
  // On the canvas Ctrl+Z goes on with the last real change.
  await page.keyboard.press("Control+z");
  assert.equal(await page.getByText("****").count(), 0);
  await page.keyboard.press("Control+y");
  assert.equal(await page.locator(".note-body").innerText(), "a ");

  // Held down, Backspace gets to the start.
  await page.keyboard.press("Enter");
  await text.click();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("- ");
  await page.keyboard.press("Control+b");
  await page.keyboard.type("süt");
  await page.keyboard.press("Enter");
  assert.equal(await value(), "- **süt**\n- ****");
  await page.keyboard.press("Enter");
  assert.equal(await value(), "- **süt**\n");
  for (let press = 0; press < 16; press++) await page.keyboard.press("Backspace");
  assert.equal(await text.evaluate((field) => field.selectionStart), 0);
});

check("no signs are left when formatted text is deleted, and Backspace takes empty signs too", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  const state = () => text.evaluate((field) => [field.value, field.selectionStart, field.selectionEnd]);
  /** What the note shows. Then it is open again. */
  const expectNote = async (body) => {
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".note-body").evaluate((node) => node.textContent), body);
    await page.keyboard.press("Enter");
    await text.click();
    await page.keyboard.press("Control+a");
  };
  await text.click();
  // One of two bold letters that Enter has put in two lines.
  await page.keyboard.press("Control+b");
  await page.keyboard.type("ab");
  for (const key of ["ArrowLeft", "Enter", "Delete"]) await page.keyboard.press(key);
  assert.equal((await state())[0], "**a**\n****");
  await expectNote("a\n");

  // Both signs go with one Backspace and the letter before them, and come back with one Ctrl+Z.
  await page.keyboard.type("a ");
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+i");
  await page.keyboard.press("Backspace");
  assert.deepEqual(await state(), ["a", 1, 1]);
  await page.keyboard.press("Control+z");
  assert.equal((await state())[0], "a ******");
  await page.keyboard.press("Control+y");
  await page.keyboard.type("x");
  assert.equal((await state())[0], "ax");
  await expectNote("ax");

  // Words that were made bold earlier, deleted one by one and all at once.
  for (const remove of [["Control+Backspace", "Control+Backspace"], ["Control+Shift+ArrowLeft", "Control+Shift+ArrowLeft", "Delete"]]) {
    await page.keyboard.type("one two");
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+b");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".note strong").innerText(), "one two");
    await page.keyboard.press("Enter");
    await text.click();
    await text.evaluate((field) => field.setSelectionRange(9, 9));
    for (const key of remove) await page.keyboard.press(key);
    assert.equal((await state())[0], "****");
    await expectNote("");
  }

  // A sign whose partner was replaced stays, and with the new one it is bold again.
  await page.keyboard.type("**bold**");
  await text.evaluate((field) => field.setSelectionRange(2, 2));
  await page.keyboard.press("Shift+End");
  await page.keyboard.type("new**");
  assert.equal((await state())[0], "**new**");
  await expectNote("new");
});

check("a deleted note comes back in its group when the rest of it was moved without the header", async ({ open, dataDir }) => {
  const item = (id, x, y, groupId = "g") => ({ id, x, y, title: id, tags: [], body: "", groupId, createdAt: 1, updatedAt: 1 });
  const board = {
    ...{ version: 3, deleted: [], arrows: [], photos: [], deletedPhotos: [] },
    notes: [item("One", 0, 0), item("Two", 264, 0), item("Three", 0, 224)],
    groups: [{ id: "g", name: "Trip", collapsed: false }],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const boxOf = (title) => note(page, title).boundingBox();
  const middleOf = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
  const [one, two, three] = [await boxOf("One"), await boxOf("Two"), await boxOf("Three")];
  /** The canvas may go to the restored note, so its place counts from the note that has always been there. */
  const expectBeside = async (title, before) => {
    const [now, beside] = [await boxOf(title), await boxOf("One")];
    const [x, y] = [now.x - beside.x - before.x + one.x, now.y - beside.y - before.y + one.y];
    assert.ok(Math.abs(x) < 3 && Math.abs(y) < 3, `${title} is ${x} and ${y} away from its place`);
  };
  const remove = async (title) => {
    await note(page, title).click();
    await page.keyboard.press("Delete");
  };
  const restore = async (title) => {
    await page.getByRole("button", { name: `Restore ${title}` }).click();
    await note(page, title).waitFor();
  };
  await remove("Three");
  await page.keyboard.press("Control+a");
  const start = middleOf(one);
  await drag(page, start, { x: start.x + 120, y: start.y + 90 });
  await remove("Two");
  // Now there is only one note left.
  await page.mouse.click(one.x + 120 + 20, one.y + 90 + 10);
  await page.keyboard.press("ArrowRight");
  assert.ok((await boxOf("One")).x - one.x > 120);
  await page.getByText("Recently deleted").click();
  await restore("Two");
  await expectBeside("Two", two);
  await restore("Three");
  await expectBeside("Three", three);
});

check("Backspace right after Enter takes back all of it, and one Ctrl+Z takes that back", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  const state = () => text.evaluate((field) => [field.value, field.selectionStart, field.selectionEnd]);
  await text.click();
  for (const [line, broken] of [
    ["**one two**", "**one** \n**two**"],
    ["- one two", "- one \n- two"],
    ["- [ ] *one two*", "- [ ] *one* \n- [ ] *two*"],
  ]) {
    await text.fill("");
    await page.keyboard.type(line);
    const cursor = line.indexOf("two");
    for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    const after = [broken, broken.indexOf("two"), broken.indexOf("two")];
    assert.deepEqual(await state(), after);
    await page.keyboard.press("Backspace");
    assert.deepEqual(await state(), [line, cursor, cursor]);
    await page.keyboard.press("Control+z");
    assert.equal((await state())[0], broken);
    await page.keyboard.press("Control+z");
    assert.equal((await state())[0], line);
    // Without an Enter before it, Backspace deletes one letter.
    await page.keyboard.press("End");
    await page.keyboard.press("Backspace");
    assert.equal((await state())[0], line.replace(/o(?=\W*$)/, ""));
  }
  // An Enter that ended a list comes back once, and then Backspace gets to the start.
  for (const list of ["- a\n- ", "- a\n- [ ] "]) {
    await text.fill(list);
    await page.keyboard.press("Control+End");
    await page.keyboard.press("Enter");
    assert.equal((await state())[0], "- a\n");
    await page.keyboard.press("Backspace");
    assert.equal((await state())[0], list);
    for (let press = 0; press < list.length + 2; press++) await page.keyboard.press("Backspace");
    assert.equal((await state())[0], "");
  }
});

check("the cursor stays in view in a long list, also after Enter and Ctrl+Z", async ({ open }) => {
  const { page } = await open();
  const bar = page.getByRole("toolbar", { name: "Format" });
  const text = textField(page);
  /** Where the line with the cursor is in the field. No line here is long enough to be wrapped. */
  const cursor = () =>
    text.evaluate((field) => {
      const { state, scrollDOM, contentDOM } = field.view;
      const line = state.doc.lineAt(field.selectionEnd).number - 1;
      const { top, height } = contentDOM.querySelectorAll(".cm-line")[line].getBoundingClientRect();
      const y = top - scrollDOM.getBoundingClientRect().top;
      return { line, top: y, bottom: y + height, field: field.clientHeight, scroll: field.scrollTop };
    });
  const expectCursor = async (inView, when) => {
    // The field scrolls when the page is drawn.
    await page.waitForTimeout(50);
    const place = await cursor();
    const isInView = place.top > -2 && place.bottom < place.field + 2;
    assert.equal(isInView, inView, `${when}: ${JSON.stringify(place)}`);
    return place;
  };
  /** Puts the cursor at the end of a line, and then scrolls. */
  const goTo = (line, scroll) =>
    text.evaluate(
      (field, [line, scroll]) => {
        const end = field.value.split("\n").slice(0, line + 1).join("\n").length;
        field.setSelectionRange(end, end);
        field.scrollTop = scroll;
      },
      [line, scroll],
    );

  await page.mouse.dblclick(700, 300);
  await page.keyboard.type("Shopping");
  await page.keyboard.press("Enter");
  await bar.getByRole("button", { name: "Checklist", exact: true }).click();
  for (let item = 1; item <= 12; item++) {
    await page.keyboard.type(`item ${item}`);
    await page.keyboard.press("Enter");
    await expectCursor(true, `after Enter in item ${item}`);
  }
  const last = await cursor();
  assert.ok(last.line === 12 && last.scroll > 50, "the list is longer than the field");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+y");
  await expectCursor(true, "after Ctrl+Z and Ctrl+Y at the end");

  // In the middle, with the cursor in the last line that can be seen.
  await goTo(0, 0);
  const { bottom, field } = await cursor();
  const lowest = Math.floor(field / bottom) - 1;
  await goTo(lowest, 0);
  await expectCursor(true, "in the lowest line");
  await page.keyboard.press("Enter");
  assert.equal((await expectCursor(true, "after Enter in the lowest line")).line, lowest + 1);
  await text.evaluate((field) => (field.scrollTop = field.scrollHeight));
  await expectCursor(false, "scrolled away before Ctrl+Z");
  await page.keyboard.press("Control+z");
  await expectCursor(true, "after Ctrl+Z of an Enter");

  // The buttons never scroll, even when the cursor is out of view.
  for (const name of ["Bold", "Italic", "Strikethrough", "Heading", "List", "Checklist"]) {
    for (const [line, scroll] of [[0, 90], [11, 0]]) {
      await goTo(line, scroll);
      await expectCursor(false, `before ${name}`);
      await bar.getByRole("button", { name, exact: true }).click();
      // A heading is higher, and the lines below it stay where they are.
      const moved = (await cursor()).scroll - scroll;
      assert.ok(name === "Heading" ? Math.abs(moved) < 4 : moved === 0, `${name} leaves the scroll position alone`);
      await page.keyboard.press("Control+z");
      await expectCursor(true, `after Ctrl+Z of ${name}`);
    }
  }

  // With items of several lines, typing tells whether the cursor was in view: it scrolls if not.
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  const scroll = async () => {
    await page.waitForTimeout(50);
    return text.evaluate((field) => field.scrollTop);
  };
  for (let item = 0; item < 6; item++) {
    const words = `${item ? "" : "- [ ] "}item ${item} with a text that is far too long for a single line of the note`;
    await page.keyboard.type(words);
    await page.keyboard.press("Enter");
    const before = await scroll();
    await page.keyboard.type("a");
    assert.equal(Math.round(await scroll()), Math.round(before), `in view after the long item ${item}`);
    await page.keyboard.press("Backspace");
  }
  assert.ok((await scroll()) > 100);
  for (const [line, top] of [[1, 0], [2, 0], [3, 20], [1, 200]]) {
    await goTo(line, top);
    await page.keyboard.press("Enter");
    const before = await scroll();
    await page.keyboard.type("a");
    assert.equal(Math.round(await scroll()), Math.round(before), `in view after Enter in line ${line}`);
  }
});

check("checklists are ticked on the canvas, at every zoom level", async ({ open, dataDir }) => {
  const item = { x: 300, y: 200, tags: [], groupId: null, createdAt: 1, updatedAt: 1 };
  const lines = Array.from({ length: 20 }, (_, index) => `\nline ${index}`).join("");
  const body = `- [ ] süt\n- [x] ışık${lines}`;
  const notes = [{ id: "list", title: "List", body, ...item }];
  writeFileSync(
    join(dataDir, "board.json"),
    JSON.stringify({ version: 1, notes, groups: [], arrows: [], deleted: [] }),
  );
  const { page, close } = await open();
  const boxes = page.locator(".text-box");
  const isTicked = () => boxes.evaluateAll((all) => all.map((box) => box.checked));
  const clickBox = async (index) => {
    const { x, y, width, height } = await boxes.nth(index).boundingBox();
    await page.mouse.click(x + width / 2, y + height / 2);
  };
  await boxes.first().waitFor();
  assert.deepEqual(await isTicked(), [false, true]);

  const zoom = () =>
    page.locator(".react-flow__viewport").evaluate((view) => new DOMMatrix(getComputedStyle(view).transform).a);
  const levels = [];
  for (const [key, times] of [["", 1], ["Control+=", 4], ["Control+-", 12]]) {
    for (let press = 0; key && press < times; press++) {
      await page.keyboard.press(key);
      await page.waitForTimeout(200);
    }
    levels.push(await zoom());
    await clickBox(0);
    assert.deepEqual(await isTicked(), [true, true], `ticked at zoom ${levels.at(-1)}`);
    await expectCount(page, ".react-flow__node.selected, .note.is-editing", 0);
    await clickBox(0);
    assert.deepEqual(await isTicked(), [false, true]);
    await expectCount(page, ".note.is-editing", 0);
  }
  assert.ok(levels[1] > 1.5 && levels[2] < 0.3, `zoom levels ${levels}`);
  await page.keyboard.press("Control+0");
  await page.waitForTimeout(500);

  // Pulling at a box moves nothing. Every other part of the note is there to drag it.
  const place = () => note(page, "List").boundingBox();
  const start = await place();
  const { x, y } = await boxes.first().boundingBox();
  await drag(page, { x: x + 5, y: y + 5 }, { x: x + 80, y: y + 60 });
  assert.deepEqual(await place(), start);
  const text = await page.getByText("ışık").boundingBox();
  await drag(page, { x: text.x + 5, y: text.y + 5 }, { x: text.x + 65, y: text.y + 45 });
  const moved = await place();
  assert.ok(Math.abs(moved.x - start.x - 60) < 4 && Math.abs(moved.y - start.y - 40) < 4);

  // The wheel scrolls the text, because the drag has selected the note.
  await page.mouse.wheel(0, 100);
  await page.waitForTimeout(300);
  assert.ok((await page.locator(".note-body").evaluate((element) => element.scrollTop)) > 0);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(300);

  await clickBox(1);
  assert.deepEqual(await isTicked(), [false, false]);
  await page.keyboard.press("Control+z");
  assert.deepEqual(await isTicked(), [false, true]);
  await clickBox(0);
  await page.getByText("ışık").dblclick();
  assert.equal(await textField(page).inputValue(), body.replace("[ ]", "[x]"));
  await close();
  const saved = JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8"));
  assert.equal(saved.version, 3);
  assert.equal(saved.notes[0].body, body.replace("[ ]", "[x]"));
});

check("undo, redo and Recently deleted work", async ({ open }) => {
  const first = await open();
  await addNoteAt(first.page, 600, 300, "Come back");
  await first.page.keyboard.press("Delete");
  await first.page.keyboard.press("Control+z");
  await note(first.page, "Come back").waitFor();
  await first.page.keyboard.press("Control+y");
  await expectCount(first.page, ".note", 0);
  await first.close();

  const { page } = await open();
  await page.getByText("Recently deleted").click();
  assert.match(await page.locator(".recently-deleted").innerText(), /30 days left/);
  await page.getByRole("button", { name: "Restore Come back" }).click();
  await note(page, "Come back").waitFor();
});

check("notes are connected by dragging, and the arrow follows them", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 450, 250, "From");
  await addNoteAt(page, 900, 500, "To");
  await dragDot(page, "From", { x: 860, y: 460 });
  await page.getByText("Arrow from From to To").waitFor();
  await expectCount(page, ".note", 2);

  const line = page.locator(".arrow-line");
  const before = await line.getAttribute("d");
  await drag(page, { x: 900, y: 500 }, { x: 900, y: 300 });
  assert.notEqual(await line.getAttribute("d"), before);

  // A click on the line itself, not on a button.
  await page.mouse.click(400, 600);
  const { x, y } = await placeOnArrow(page, 0.4);
  await page.mouse.click(x, y);
  await page.getByRole("button", { name: "Make undirected" }).click();
  await expectCount(page, ".arrow-head", 0);
  await page.keyboard.press("Delete");
  await expectCount(page, ".arrow-line", 0);
});

check("an arrow stays at the dots it was drawn between, also after a restart", async ({ open }) => {
  /** How far the ends of the line are from the middle of a side of the notes. */
  const expectEnds = async (page, fromSide, toSide) => {
    const ends = [await placeOnArrow(page, 0), await placeOnArrow(page, 1)];
    for (const [index, [title, side]] of [["From", fromSide], ["To", toSide]].entries()) {
      const box = await note(page, title).boundingBox();
      const [across, down] = { left: [0, 0.5], right: [1, 0.5], top: [0.5, 0], bottom: [0.5, 1] }[side];
      const dot = { x: box.x + box.width * across, y: box.y + box.height * down };
      const away = Math.hypot(ends[index].x - dot.x, ends[index].y - dot.y);
      assert.ok(away < 7, `the ${side} dot of ${title} is ${away} away`);
    }
  };
  const first = await open();
  await addNoteAt(first.page, 450, 250, "From");
  await addNoteAt(first.page, 900, 500, "To");
  // Near the lower edge, not on a dot.
  await dragDot(first.page, "From", { x: 880, y: 590 }, "left");
  await expectEnds(first.page, "left", "bottom");
  // Again, to the dot on the right side.
  const to = await note(first.page, "To").boundingBox();
  await dragDot(first.page, "From", { x: to.x + to.width + 4, y: to.y + to.height / 2 }, "top");
  await expectCount(first.page, ".arrow-line", 1);
  await expectEnds(first.page, "top", "right");
  await drag(first.page, { x: 900, y: 500 }, { x: 700, y: 550 });
  await expectEnds(first.page, "top", "right");
  await first.close();

  const { page } = await open();
  await note(page, "To").waitFor();
  await expectEnds(page, "top", "right");
});

check("Esc gives up an arrow while it is pulled, and the selection stays", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 450, 250, "From");
  await addNoteAt(page, 900, 250, "To");
  await addNoteAt(page, 450, 600, "Selected");
  const selected = () => page.locator(".react-flow__node.selected").innerText();
  // Over another note, over the note where it began, and over the empty canvas.
  for (const [x, y] of [[900, 250], [420, 230], [900, 600]]) {
    const dot = await dotOf(page, "From", "right");
    await page.mouse.move(dot.x, dot.y);
    await page.mouse.down();
    await page.mouse.move(700, 350, { steps: 5 });
    await page.mouse.move(x, y, { steps: 5 });
    await expectCount(page, ".react-flow__connection, .canvas.is-connecting", 2);
    await page.keyboard.down("Escape");
    // The key is held for a moment.
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expectCount(page, ".react-flow__connection, .canvas.is-connecting", 0);
    await page.mouse.move(x + 10, y + 5, { steps: 3 });
    await page.mouse.up();
    await expectCount(page, ".react-flow__connection, .arrow-line", 0);
    assert.match(await selected(), /Selected/);
  }
  await dragDot(page, "From", { x: 900, y: 250 });
  await page.getByText("Arrow from From to To").waitFor();
  await page.keyboard.press("Escape");
  await expectCount(page, ".react-flow__edge.selected", 0);
});

check("an arrow is seen on a photo that covers its end, and the mouse finds the photo", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 400, 250, "From");
  await addNoteAt(page, 950, 350, "To");
  await dragDot(page, "From", { x: 835, y: 350 });
  await giveFiles(page, "drop", [{ name: "a.jpg", bytes: await drawPicture(page, {}) }], { x: 850, y: 650 });
  await page.locator(".photo").waitFor();
  await expectCount(page, ".arrows-on-top", 0);
  await drag(page, { x: 850, y: 650 }, { x: 850, y: 350 });
  await page.getByText("Sticks to To").waitFor();
  await expectCount(page, ".arrows-on-top .arrow-head", 1);

  const head = page.locator(".react-flow__edge .arrow-head");
  const place = await head.boundingBox();
  const to = await note(page, "To").boundingBox();
  assert.ok(Math.abs(place.x + place.width + 5 - to.x) < 1, "it ends at the chosen dot");
  assert.deepEqual(await page.locator(".arrows-on-top .arrow-head").boundingBox(), place);
  const at = { x: place.x + place.width / 2, y: place.y + place.height / 2 };
  const found = (selector) =>
    page.evaluate(({ x, y, selector }) => Boolean(document.elementFromPoint(x, y)?.closest(selector)), { ...at, selector });
  assert.ok(await found(".photo"), "a click there is for the photo");
  // Only for this question the drawing takes part, to know what is on top.
  await page.locator(".arrows-on-top").evaluate((element) => (element.style.pointerEvents = "all"));
  assert.ok(await found(".arrows-on-top .arrow-head"), "the head is on top");
  await page.locator(".arrows-on-top").evaluate((element) => (element.style.pointerEvents = ""));

  await drag(page, at, { x: at.x, y: at.y + 260 });
  await expectCount(page, ".arrows-on-top", 0);
  assert.deepEqual(await head.boundingBox(), place);
});

check("an arrow between two notes that touch or overlap is on top of them, and the mouse finds the notes", async ({ open, dataDir }) => {
  const item = (id, x, y) => ({ id, x, y, title: id, tags: [], body: "", groupId: null, createdAt: 1, updatedAt: 1 });
  const arrow = (from, to, fromSide, toSide) => ({ id: from + to, from, to, directed: true, fromSide, toSide });
  const board = {
    ...{ version: 3, deleted: [], groups: [], photos: [], deletedPhotos: [] },
    // The first two overlap, and the second one covers the dot of the first. The others touch exactly.
    notes: [item("A", 40, 60), item("B", 240, 10), item("C", 600, 60), item("D", 600, 260), item("E", 40, 400), item("F", 280, 400)],
    arrows: [arrow("A", "B", "right", "right"), arrow("C", "D", "bottom", "top"), arrow("E", "F", null, null)],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  await expectCount(page, ".note", 6);
  await expectCount(page, ".arrows-on-top", 4);
  /** What is at the middle of each head: the note that the mouse finds, and whether the head is drawn on it. */
  const atHeads = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".react-flow__edge .arrow-head")].map((head) => {
        const { x, y, width, height } = head.getBoundingClientRect();
        const at = [x + width / 2, y + height / 2];
        const forMouse = document.elementFromPoint(...at)?.closest(".note")?.innerText.trim() ?? null;
        const drawings = [...document.querySelectorAll(".arrows-on-top")];
        // Only for this question the drawings take part, to know what is on top.
        for (const drawing of drawings) drawing.style.pointerEvents = "all";
        const isDrawnOn = Boolean(document.elementFromPoint(...at)?.closest(".arrows-on-top"));
        for (const drawing of drawings) drawing.style.pointerEvents = "";
        return { forMouse, isDrawnOn };
      }),
    );
  // The last one goes around its two notes, where no note covers it.
  assert.deepEqual(await atHeads(), [
    { forMouse: "B", isDrawnOn: true },
    { forMouse: "D", isDrawnOn: true },
    { forMouse: null, isDrawnOn: false },
  ]);

  // Pulled apart, the arrow is as always, at the dots that were chosen.
  const { x, y } = await note(page, "D").boundingBox();
  await drag(page, { x: x + 30, y: y + 150 }, { x: x + 30, y: y + 250 });
  await expectCount(page, ".arrows-on-top", 2);
  assert.deepEqual((await atHeads())[1], { forMouse: null, isDrawnOn: false });
});

check("undo shows a group again that it moves out of view, and else the canvas stays", async ({ open, dataDir }) => {
  const item = (id, x, y, groupId = null) => ({ id, x, y, title: id, tags: [], body: "", groupId, createdAt: 1, updatedAt: 1 });
  const board = {
    ...{ version: 3, deleted: [], arrows: [], photos: [], deletedPhotos: [] },
    notes: [item("Inside", 100, 100, "g"), item("Other", 600, 500)],
    groups: [{ id: "g", name: "Trip", collapsed: false }],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const canvas = await page.locator(".canvas").boundingBox();
  const boxOf = (title) => note(page, title).boundingBox();
  const header = await page.locator(".group-header").boundingBox();
  await drag(page, { x: header.x + 120, y: header.y + 12 }, { x: header.x + 520, y: header.y + 162 });
  const other = await boxOf("Other");
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(200);
  assert.deepEqual(await boxOf("Other"), other, "the old place is in view, so the canvas stays");
  await page.keyboard.press("Control+y");
  await page.waitForTimeout(200);
  assert.deepEqual(await boxOf("Other"), other);

  // The old place of the group is left of the view then, and the group is not.
  await drag(page, { x: canvas.x + 450, y: canvas.y + 600 }, { x: canvas.x + 50, y: canvas.y + 600 });
  assert.ok((await boxOf("Other")).x < other.x - 390);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(200);
  const frame = await page.locator('.react-flow__node[data-id="g"]').boundingBox();
  assert.ok(frame.x >= canvas.x && frame.x + frame.width <= canvas.x + canvas.width, "all of the group is in view");
});

check("an arrow can be clicked where only the way around its note is in view", async (t) => {
  const item = (id, x, y) => ({
    ...{ id, x, y, title: id, body: "", tags: [], groupId: null, createdAt: 1, updatedAt: 1 },
  });
  const arrow = { id: "arrow", from: "One", to: "Two", directed: true, fromSide: "left", toSide: "top" };
  const board = {
    ...{ version: 2, groups: [], deleted: [], arrows: [arrow] },
    notes: [item("One", 0, 0), item("Two", 500, 0)],
  };
  writeFileSync(join(t.dataDir, "board.json"), JSON.stringify(board));
  const { page } = await t.open();
  const canvas = await page.locator(".canvas").boundingBox();
  // First the edge of the note is in view too, then only what is beside it.
  for (const [x, notes] of [[canvas.width - 2, 1], [canvas.width + 20, 0]]) {
    const viewport = { x, y: 200, zoom: 1 };
    await page.evaluate((value) => localStorage.setItem("viewport", JSON.stringify(value)), viewport);
    await page.reload();
    await expectCount(page, ".arrow-line", 1);
    await expectCount(page, ".note", notes);
    // The line goes up 30 beside the note.
    await page.mouse.click(canvas.x + x - 30, canvas.y + 230);
    await page.getByText("Arrow from One to Two").waitFor();
  }
  await page.keyboard.press("Delete");
  await expectCount(page, ".arrow-line", 0);
});

check("a group collapses with its arrows, moves as one and comes back", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 480, 260, "One");
  await addNoteAt(page, 780, 260, "Two");
  await addNoteAt(page, 1050, 620, "Outside");
  await page.keyboard.down("Control");
  await note(page, "Two").click();
  await page.keyboard.up("Control");
  await page.keyboard.press("l");
  await page.keyboard.press("Escape");
  await note(page, "One").click();
  await page.keyboard.down("Control");
  await note(page, "Two").click();
  await page.keyboard.up("Control");
  await page.keyboard.press("Control+g");
  await page.keyboard.type("Plans");
  await page.keyboard.press("Enter");

  await page.keyboard.press("c");
  await page.locator(".group.is-collapsed").waitFor();
  await expectCount(page, ".note", 1);
  await expectCount(page, ".arrow-line", 1);

  const card = await page.locator(".group").boundingBox();
  await drag(page, { x: card.x + 100, y: card.y + 30 }, { x: card.x + 130, y: card.y + 230 });
  await expectCount(page, ".arrow-line", 1);
  await page.keyboard.press("c");
  await expectCount(page, ".arrow-line", 1);
  const one = await note(page, "One").boundingBox();
  assert.ok(Math.abs(one.x + one.width / 2 - 510) < 4 && Math.abs(one.y + one.height / 2 - 460) < 4);

  // The canvas can be grabbed inside the frame, between the notes.
  const before = await note(page, "Outside").boundingBox();
  const frame = await page.locator(".group").boundingBox();
  await drag(page, { x: 660, y: frame.y + 150 }, { x: 640, y: frame.y + 120 });
  const after = await note(page, "Outside").boundingBox();
  assert.ok(Math.abs(after.x - before.x + 20) < 3 && Math.abs(after.y - before.y + 30) < 3);
});

check("a click selects only the clicked one of several notes, and a drag keeps all", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 450, 250, "One");
  await addNoteAt(page, 750, 250, "Two");
  await addNoteAt(page, 1050, 250, "Three");
  const selected = ".react-flow__node.selected";
  await page.keyboard.press("Control+a");
  await expectCount(page, selected, 3);
  const before = await note(page, "Three").boundingBox();
  await drag(page, { x: 450, y: 250 }, { x: 450, y: 400 });
  await expectCount(page, selected, 3);
  assert.ok(Math.abs((await note(page, "Three").boundingBox()).y - before.y - 150) < 3);

  await page.mouse.click(750, 400);
  await expectCount(page, selected, 1);
  await page.getByText("1 note", { exact: true }).waitFor();
  await page.keyboard.down("Control");
  await page.mouse.click(450, 400);
  await expectCount(page, selected, 2);
  await page.mouse.click(750, 400);
  await page.keyboard.up("Control");
  await expectCount(page, selected, 1);
  assert.match(await page.locator(selected).innerText(), /One/);
  await page.keyboard.press("Control+a");
  await page.mouse.dblclick(1050, 400);
  assert.equal(await page.getByLabel("Title", { exact: true }).inputValue(), "Three");
});

check("a search result moves the canvas to a note in a collapsed group", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 480, 260, "Far away");
  await page.keyboard.press("Control+g");
  await page.keyboard.press("Enter");
  await page.keyboard.press("c");
  for (let i = 0; i < 4; i++) await drag(page, { x: 1100, y: 650 }, { x: 300, y: 650 });
  await addNoteAt(page, 700, 400, "Here");

  await page.keyboard.press("Control+f");
  await page.keyboard.type("far");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  const found = await note(page, "Far away").boundingBox();
  const canvas = await page.locator(".canvas").boundingBox();
  assert.ok(Math.abs(found.x + found.width / 2 - canvas.x - canvas.width / 2) < 3);
  assert.ok(Math.abs(found.y + found.height / 2 - canvas.y - canvas.height / 2) < 3);
});

check("long texts are cut in the sidebar and push nothing aside", async ({ open, dataDir }) => {
  const long = (start) => `${start}${"abcdefghij".repeat(30)}`;
  const item = (id, title, more) => ({
    ...{ id, x: 0, y: 0, title, body: "", tags: [], groupId: null, createdAt: 1, updatedAt: 1 },
    ...more,
  });
  const board = {
    version: 1,
    notes: [
      item("link", long("https://"), { tags: [long("tag")], groupId: "group" }),
      item("words", "many words ".repeat(30), { y: 300, tags: ["short"] }),
    ],
    groups: [{ id: "group", name: long("group"), collapsed: false }],
    arrows: [],
    deleted: [{ note: item("gone", long("gone")), deletedAt: Date.now(), arrows: [] }],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  await page.getByText("Recently deleted").click();
  for (const size of [{ width: 1200, height: 800 }, { width: 640, height: 480 }]) {
    await page.setViewportSize(size);
    for (const query of ["", long("nothing")]) {
      await page.getByRole("searchbox").fill(query);
      const problems = await page.evaluate(() => {
        const sidebar = document.querySelector(".sidebar").getBoundingClientRect();
        const canvas = document.querySelector(".canvas").getBoundingClientRect();
        const found = [];
        if (sidebar.width !== 250) found.push(`the sidebar is ${sidebar.width} wide`);
        if (canvas.left !== 250 || canvas.right !== innerWidth) found.push("the canvas has moved");
        for (const element of document.querySelectorAll(".sidebar *")) {
          const { right, width } = element.getBoundingClientRect();
          // What is inside of a cut text may be longer.
          const cut = element.parentElement.closest(".row-text, .is-cut");
          if (width && right > 250 && !cut) found.push(`${element.className} ends at ${right}`);
        }
        for (const element of document.querySelectorAll(".sidebar .rows, .sidebar .section")) {
          if (element.scrollWidth > element.clientWidth) found.push(`${element.className} scrolls sideways`);
        }
        // Counts and buttons are whole and to the right of the text that is cut.
        for (const element of document.querySelectorAll(".row .count, .row .button")) {
          const box = element.getBoundingClientRect();
          if (box.width && (box.right > 250 || box.width < 5)) found.push(`${element.textContent} is hidden`);
        }
        return found;
      });
      assert.deepEqual(problems, [], `${size.width} wide, searching for "${query.slice(0, 7)}"`);
    }
  }
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.getByRole("searchbox").fill("");
  await page.getByRole("button", { name: /^Restore gone/ }).click();
  await expectCount(page, ".recently-deleted .row", 0);
});

check("the look follows the button at once and after a restart", async ({ open }) => {
  const background = (page) =>
    page.locator(".react-flow").evaluate((element) => getComputedStyle(element).backgroundColor);
  const looks = { dark: "rgb(31, 30, 27)", light: "rgb(244, 242, 237)" };
  const lookButton = (page) => page.getByRole("button", { name: /^Switch to the/ });
  // The button names the look that a click gives.
  const offered = async (page) =>
    (await lookButton(page).getAttribute("aria-label")).includes("dark") ? "dark" : "light";
  const shown = async (page) => ((await offered(page)) === "dark" ? "light" : "dark");

  const first = await open();
  assert.equal(await background(first.page), looks[await shown(first.page)], "it starts like the system");
  // Twice, so that the look after the restart is once the other one than the system has.
  let app = first;
  for (let round = 0; round < 2; round++) {
    const wanted = await offered(app.page);
    await lookButton(app.page).click();
    assert.equal(await background(app.page), looks[wanted]);
    await app.close();
    app = await open();
    assert.equal(await background(app.page), looks[wanted], "it is remembered");
    assert.equal(await shown(app.page), wanted);
  }

  // The dots move and grow with the canvas.
  const dots = app.page.locator(".react-flow__background pattern");
  const width = Number(await dots.getAttribute("width"));
  await app.page.mouse.move(700, 400);
  await app.page.mouse.wheel(0, -300);
  await app.page.waitForTimeout(300);
  assert.ok(Number(await dots.getAttribute("width")) > width);
});

check("an edit survives closing the window right after the last key", async ({ open }) => {
  const first = await open();
  await first.page.keyboard.press("n");
  await first.page.keyboard.type("Typed just now");
  await first.close();

  const second = await open();
  await note(second.page, "Typed just now").waitFor();
});

check("the close button hides the app in the tray, and the tray brings it back", async (t) => {
  t.setSettings({});
  const app = await t.open();
  const { page } = app;
  const isVisible = async (expected) => {
    for (let wait = 0; wait < 10 && app.isVisible() !== expected; wait++) await page.waitForTimeout(100);
    assert.equal(app.isVisible(), expected, "the window is visible");
  };
  await addNoteAt(page, 450, 300, "Stays");
  await drag(page, { x: 800, y: 600 }, { x: 860, y: 640 });
  const before = await note(page, "Stays").boundingBox();

  app.askToClose();
  await page.getByRole("dialog", { name: "The app keeps running" }).waitFor();
  await isVisible(true);
  await page.getByRole("button", { name: "Got it" }).click();
  await isVisible(false);
  assert.match(readFileSync(join(t.dataDir, "board.json"), "utf8"), /Stays/);

  clickIcon(app);
  await isVisible(true);
  assert.deepEqual(await note(page, "Stays").boundingBox(), before);

  // Told once is enough.
  app.askToClose();
  await isVisible(false);
  app.windowMessage("choose-open");
  await isVisible(true);

  // A second start ends at once and shows the first window, hidden or not.
  app.askToClose();
  await isVisible(false);
  for (let start = 0; start < 2; start++) {
    assert.equal(await t.startAgain(), 0);
    await isVisible(true);
    assert.equal(app.hasExited(), false);
  }

  app.askToClose();
  await isVisible(false);
  app.windowMessage("choose-quit");
  await app.waitForEnd();
  await note((await t.open()).page, "Stays").waitFor();
});

check("the window has the icons drawn for the title bar and the taskbar", async ({ open }) => {
  const app = await open();
  const scale = await app.page.evaluate(() => devicePixelRatio);
  const sizes = [16, 20, 24, 32, 40, 48, 64, 256];
  const drawn = [16, 32].map((size) => String(sizes.find((has) => has >= size * scale)));
  const file = fileURLToPath(new URL("../src-tauri/icons/icon.ico", import.meta.url));
  assert.deepEqual(app.windowMessage("compare-icons", file).split(/\r?\n/), drawn);
});

check("a note that was open when the window was closed can be written on", async (t) => {
  t.setSettings({ trayExplained: true });
  const app = await t.open();
  await app.page.mouse.dblclick(450, 300);
  await app.page.keyboard.type("Openn");
  app.askToClose();
  await app.page.waitForTimeout(500);
  assert.equal(app.isVisible(), false);
  clickIcon(app);
  await app.page.waitForTimeout(500);
  assert.equal(app.isVisible(), true);
  await app.page.keyboard.press("Backspace");
  await app.page.keyboard.type(" again");
  assert.equal(await app.page.getByLabel("Title", { exact: true }).inputValue(), "Open again");

  // The same in the text, with the cursor in the middle of it.
  const text = textField(app.page);
  await text.click();
  await app.page.keyboard.type("one **two** three");
  for (let press = 0; press < 6; press++) await app.page.keyboard.press("ArrowLeft");
  app.askToClose();
  await app.page.waitForTimeout(500);
  assert.equal(app.isVisible(), false);
  clickIcon(app);
  await app.page.waitForTimeout(500);
  await app.page.keyboard.type("X");
  await app.page.keyboard.press("Shift+ArrowLeft");
  assert.equal(await text.inputValue(), "one **twoX** three");
  const { selectionStart, selectionEnd } = await text.evaluate(({ selectionStart, selectionEnd }) => ({ selectionStart, selectionEnd }));
  assert.deepEqual([selectionStart, selectionEnd], [9, 10]);
});

check("three clicks select a line, and what is typed then leaves the next one alone", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  const text = textField(page);
  await text.click();
  await text.fill("one **two**\n- three\nlast");
  const { x, y } = await text.boundingBox();
  await page.mouse.click(x + 20, y + 10, { clickCount: 3 });
  await page.keyboard.type("x");
  assert.equal(await text.seen(), "x\nthree\nlast");
  assert.match(await text.inputValue(), /\n- three\nlast$/);
});

check("Tab goes from the title to the text and on to the tags, and back", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Title");
  // Long enough for a scroll bar.
  await textField(page).fill("line\n".repeat(60));
  for (const [key, typed] of [["Tab", "A"], ["Tab", "tag"], ["Shift+Tab", "B"], ["Shift+Tab", "C"]]) {
    await page.keyboard.press(key);
    await page.keyboard.type(typed);
  }
  assert.equal((await textField(page).inputValue()).replaceAll("line\n", ""), "AB");
  assert.match(await page.getByLabel("Title", { exact: true }).inputValue(), /C/);
  await expectCount(page, ".note-tags button.tag", 1);
});

check("a click on the scroll bar of an open text leaves the keyboard in the text", async ({ open, dataDir }) => {
  const item = { y: 200, title: "Long", tags: [], groupId: null, createdAt: 1, updatedAt: 1 };
  // The second one is in the box for very long texts.
  const bodies = ["one word\n".repeat(60), "one word\n".repeat(3000)];
  const notes = bodies.map((body, index) => ({ ...item, id: "n" + index, x: 100 + index * 300, body }));
  writeFileSync(join(dataDir, "board.json"), JSON.stringify({ version: 1, notes, groups: [], arrows: [], deleted: [] }));
  const { page } = await open();
  await note(page, "Long").first().waitFor();
  for (const [index, body] of bodies.entries()) {
    const place = page.locator(`.react-flow__node[data-id="n${index}"] .note-body`);
    const { x, y } = await place.boundingBox();
    await page.mouse.dblclick(x + 100, y + 30);
    const text = textField(page);
    await page.keyboard.press("Control+Home");
    const bar = await text.evaluate(({ view }) => {
      const { right, top, height } = view.scrollDOM.getBoundingClientRect();
      return { x: right - 4, y: top + height * 0.7 };
    });
    await page.mouse.click(bar.x, bar.y);
    await page.waitForTimeout(300);
    assert.ok((await text.evaluate((field) => field.scrollTop)) > 0, "it has scrolled");
    await page.keyboard.type("X");
    assert.equal(await text.inputValue(), "X" + body);
    await page.keyboard.press("Escape");
    await page.mouse.click(900, 700);
    await page.waitForTimeout(600);
  }
});

check("quitting from the tray saves, and asks in the window when that fails", async (t) => {
  t.setSettings({ trayExplained: true });
  const app = await t.open();
  const { page } = app;
  await addNoteAt(page, 450, 300, "First");
  await page.getByText("Saved", { exact: true }).waitFor();
  mkdirSync(join(t.dataDir, "board.json.unfinished"));
  await page.keyboard.press("n");
  await page.keyboard.type("Typed just now");
  app.windowMessage("choose-quit");
  const question = page.getByRole("dialog", { name: "Changes are not saved" });
  await question.waitFor();
  // Longer than the app waits for a page that does not answer.
  await page.waitForTimeout(11_000);
  assert.equal(app.hasExited(), false);

  rmdirSync(join(t.dataDir, "board.json.unfinished"));
  await question.getByRole("button", { name: "Save and close" }).click();
  await app.waitForEnd();
  await note((await t.open()).page, "Typed just now").waitFor();
});

check("quitting while photos are added finishes them, however long it takes", async (t) => {
  t.setSettings({ trayExplained: true });
  const app = await t.open();
  const { page } = app;
  const bytes = await drawPicture(page, { width: 2000, height: 1500 });
  // Every picture waits twice, for itself and for its small version. All of them together
  // take longer than the app waits for a page.
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      await new Promise((done) => setTimeout(done, 1800));
      return read.call(this);
    };
  });
  const files = Array.from({ length: 4 }, (_, index) => ({ name: `${index}.jpg`, bytes }));
  await giveFiles(page, "drop", files, { x: 700, y: 400 });
  app.windowMessage("choose-quit");
  await page.getByRole("dialog", { name: "Photos are being added" }).waitFor();
  await page.waitForTimeout(10_500);
  assert.equal(app.hasExited(), false);
  await app.waitForEnd();
  assert.equal(savedBoard(t.dataDir).photos.length, 4);
});

check("quitting ends the app even when its page does not answer", async (t) => {
  t.setSettings({ trayExplained: true });
  const app = await t.open();
  void app.page.evaluate(() => {
    for (;;);
  }).catch(() => {});
  app.windowMessage("choose-quit");
  await new Promise((done) => setTimeout(done, 5000));
  await app.waitForEnd();
});

check("the end of the Windows session ends the hidden app and keeps the notes", async (t) => {
  t.setSettings({ trayExplained: true });
  const app = await t.open();
  await addNoteAt(app.page, 450, 300, "Before the shutdown");
  app.askToClose();
  await app.page.waitForTimeout(500);
  assert.equal(app.isVisible(), false);
  app.windowMessage("end-session");
  await app.waitForEnd();
  await note((await t.open()).page, "Before the shutdown").waitFor();
});

check("the list of groups fits in a small window, and only it hears the keys", async ({ open, dataDir }) => {
  const item = (id, x, y, groupId) => {
    return { id, x, y, title: id, body: "", tags: [], groupId, createdAt: 1, updatedAt: 1 };
  };
  const groups = Array.from({ length: 30 }, (_, index) => {
    const name = index === 3 ? "A very long name ".repeat(20) : `Group ${index + 1}`;
    return { id: `g${index}`, name, collapsed: true };
  });
  const board = {
    version: 1,
    notes: [
      item("Free", 100, 60, null),
      ...groups.map(({ id }, index) => item(`in ${id}`, index * 300, 2000, id)),
    ],
    groups,
    arrows: [],
    deleted: [],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const button = page.getByRole("combobox", { name: "Add to group" });
  const list = page.getByRole("listbox", { name: "Add to group" });
  const active = () => list.locator('[aria-selected="true"]');
  const isOpen = async (count) => expectCount(page, ".picker-list", count);
  // Everything of the active entry can be seen and clicked, and nothing goes out of the window.
  const expectFits = () =>
    page.waitForFunction(() => {
      const box = document.querySelector(".picker-list");
      const { left, right, top, bottom } = box.getBoundingClientRect();
      const row = box.querySelector('[aria-selected="true"]').getBoundingClientRect();
      const isOnTop = [row.top + 2, row.bottom - 2].every((y) =>
        box.contains(document.elementFromPoint(row.right - 4, y)),
      );
      const isInside = left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
      return isInside && isOnTop && box.scrollWidth <= box.clientWidth;
    }, undefined, { timeout: 3000 });

  await note(page, "Free").click();
  for (const size of [{ width: 1200, height: 800 }, { width: 640, height: 480 }]) {
    await page.setViewportSize(size);
    // The list closes when the window changes its size, and the page hears of that a little later.
    await page.waitForFunction((width) => innerWidth === width, size.width);
    await page.waitForTimeout(300);
    await button.focus();
    await page.keyboard.press("Enter");
    await isOpen(1);
    await expectFits();
    const bar = await page.locator(".selection-bar").boundingBox();
    const box = await list.boundingBox();
    assert.ok(box.y + box.height <= bar.y, "the list is above the bar");
    assert.ok(await list.evaluate((element) => element.scrollHeight > element.clientHeight));
    for (const [key, name] of [["End", /^Group 30/], ["Home", /^Group 1 /], ["ArrowDown", /^Group 2/]]) {
      await page.keyboard.press(key);
      assert.match(await active().innerText().then((text) => text.replace(/\s+/g, " ")), name);
      await expectFits();
    }
    await page.keyboard.press("Delete");
    await page.keyboard.press("n");
    await page.keyboard.press("Escape");
    await isOpen(0);
    await page.getByText("1 note", { exact: true }).waitFor();
    assert.ok(await button.evaluate((element) => element === document.activeElement));
  }

  // A click beside it closes it and does nothing else.
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForTimeout(300);
  await button.click();
  await isOpen(1);
  await page.mouse.click(1100, 500);
  await isOpen(0);
  await expectCount(page, ".react-flow__node.selected", 1);
  await button.click();
  await page.keyboard.type("group 7");
  await page.keyboard.press("Enter");
  await expectCount(page, ".note", 0);
  await page.getByText("Saved", { exact: true }).waitFor();
  const saved = JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8"));
  assert.equal(saved.notes.find(({ id }) => id === "Free").groupId, "g6");
  assert.equal(saved.notes.length, 31);
});

check("the bar at the bottom fits in the smallest window with every selection", async ({ open, dataDir }) => {
  const title = "A long title that is cut in the bar";
  const item = (id, x, y, groupId) => ({ id, x, y, title: id, tags: [], body: "", groupId, createdAt: 1, updatedAt: 1 });
  const photo = (id, x, groupId) => {
    const file = `${"a1".repeat(32)}.jpg`;
    return { id, x, y: 300, width: 120, file, pixelWidth: 4, pixelHeight: 3, title, groupId, noteId: null, createdAt: 1 };
  };
  const board = {
    ...{ version: 3, deleted: [], deletedPhotos: [] },
    notes: [item("One", 0, 0, "g1"), item("Two", 300, 0, "g2")],
    photos: [photo("P1", 0, "g1"), photo("P2", 600, null)],
    groups: [{ id: "g1", name: title, collapsed: false }, { id: "g2", name: "Two", collapsed: false }],
    arrows: [{ id: "arrow", from: "One", to: "P2", directed: true, fromSide: null, toSide: null }],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const selections = [["One"], ["P1"], ["One", "P2"], ["One", "Two", "P1"], ["g1"], ["g1", "g2"], ["One", "P2", "g1", "g2"], ["arrow"]];
  /** The rows of the bar, and what of it is not whole or lies on the zoom buttons. */
  const look = () =>
    page.evaluate(() => {
      const box = (element) => element.getBoundingClientRect();
      const bar = document.querySelector(".selection-bar");
      const [canvas, zoom] = [".canvas", ".react-flow__controls"].map((name) => box(document.querySelector(name)));
      const problems = [...bar.children]
        .filter((element) => {
          const { left, right, top, bottom, width } = box(element);
          const x = (left + right) / 2;
          const isOnTop = [[left + 4, top + 4], [x, (top + bottom) / 2], [right - 4, bottom - 4]].every(([x, y]) =>
            element.contains(document.elementFromPoint(x, y)),
          );
          const isCut = element.matches(".button") && element.scrollWidth > element.clientWidth;
          return !width || !isOnTop || isCut || left < canvas.left || right > zoom.left || top < canvas.top;
        })
        .map((element) => element.textContent);
      return { problems, rows: new Set([...bar.querySelectorAll(".button")].map((element) => box(element).top)).size };
    });
  for (const [width, height] of [[1200, 800], [640, 480]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.keyboard.press("Control+0");
    await page.waitForTimeout(500);
    for (const ids of selections) {
      await page.keyboard.press("Escape");
      for (const id of ids) {
        const part = board.groups.some((group) => group.id === id) ? ".group-header" : ".note, .photo";
        const target = id === "arrow" ? page.locator(".react-flow__edge") : page.locator(`.react-flow__node[data-id="${id}"]`).locator(part);
        // The bar may lie on it.
        await page.keyboard.down("Control");
        await target.first().dispatchEvent("click", { ctrlKey: true });
        await page.keyboard.up("Control");
      }
      await page.locator(".selection-bar").waitFor();
      const { problems, rows } = await look();
      assert.deepEqual(problems, [], `${width} wide, with ${ids}`);
      if (width === 1200) assert.equal(rows, 1);
    }
  }
});

check("what lies in the way of an opened group moves aside, and goes back", async ({ open, dataDir }) => {
  const item = (id, x, y, groupId = null) => ({ id, x, y, title: id, tags: [], body: "", groupId, createdAt: 1, updatedAt: 1 });
  const board = {
    ...{ version: 3, deleted: [], arrows: [], photos: [], deletedPhotos: [] },
    notes: [item("One", 300, 200, "g"), item("Two", 564, 200, "g"), item("Beside", 580, 170), item("Far", 300, 480)],
    groups: [{ id: "g", name: "Trip", collapsed: true }],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const boxOf = (title) => note(page, title).boundingBox();
  const header = () => page.locator(".group-header").boundingBox();
  const [beside, far, card] = [await boxOf("Beside"), await boxOf("Far"), await header()];
  const toggle = () => page.getByRole("button", { name: /^(Expand|Collapse) Trip$/ }).first().click();

  for (const undoes of [false, true]) {
    await toggle();
    await note(page, "Two").waitFor();
    const frame = await page.locator('.react-flow__node[data-id="g"]').boundingBox();
    const moved = await boxOf("Beside");
    const isClear =
      moved.x >= frame.x + frame.width || moved.x + moved.width <= frame.x || moved.y >= frame.y + frame.height || moved.y + moved.height <= frame.y;
    assert.ok(isClear, "the note is beside the frame");
    assert.deepEqual(await boxOf("Far"), far);
    const { x, y } = await header();
    assert.ok(Math.abs(x - card.x) < 2 && Math.abs(y - card.y) < 2, "the header stays under the mouse");
    if (undoes) await page.keyboard.press("Control+z");
    else await toggle();
    await expectCount(page, ".note", 2);
    assert.deepEqual(await boxOf("Beside"), beside);
  }
});

check("a picture dropped on a collapsed group is in it, and the message can take it back", async ({ open, dataDir }) => {
  const item = { id: "n", x: 400, y: 300, title: "One", tags: [], body: "", groupId: "g", createdAt: 1, updatedAt: 1 };
  const board = {
    ...{ version: 3, deleted: [], arrows: [], photos: [], deletedPhotos: [] },
    ...{ notes: [item], groups: [{ id: "g", name: "Trip", collapsed: true }] },
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page } = await open();
  const card = await page.locator(".group").boundingBox();
  const at = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
  const files = async (count) =>
    Promise.all(Array.from({ length: count }, async (_, index) => ({ name: `${index}.jpg`, bytes: await drawPicture(page, {}) })));
  const isSelected = () => page.locator('.react-flow__node.selected[data-id="g"]').waitFor();

  await giveFiles(page, "drop", await files(1), at);
  await page.getByText("1 photo added to Trip.").waitFor();
  await isSelected();
  await page.locator(".toast button").click();
  await page.waitForTimeout(700);
  assert.equal(savedBoard(dataDir).photos.length, 0);

  await giveFiles(page, "drop", await files(3), at);
  await page.getByText("3 photos added to Trip.").waitFor();
  await isSelected();
  await page.getByText("Saved", { exact: true }).waitFor();
  assert.deepEqual(savedBoard(dataDir).photos.map(({ groupId }) => groupId), ["g", "g", "g"]);
});

check("the list in the settings is not cut off", async ({ open }) => {
  const { page } = await open();
  await page.setViewportSize({ width: 640, height: 480 });
  await page.waitForTimeout(300);
  await openSettings(page);
  const look = page.getByRole("combobox", { name: "Look" });
  await look.click();
  const options = page.getByRole("option");
  assert.equal(await options.count(), 3);
  for (const option of await options.all()) {
    const isOnTop = await option.evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      const corners = [[left + 8, top + 2], [right - 8, bottom - 2]];
      return corners.every(([x, y]) => element.contains(document.elementFromPoint(x, y)));
    });
    assert.ok(isOnTop, await option.innerText());
  }
  await page.keyboard.press("Escape");
  await expectCount(page, ".picker-list", 0);
  assert.ok(await page.locator("#settings").evaluate((dialog) => dialog.open));
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#settings").evaluate((dialog) => !dialog.open));
});

check("the look can follow the system again", async ({ open }) => {
  const { page } = await open();
  const dark = () => page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const system = await dark();
  await page.getByRole("button", { name: "Settings" }).click();
  const look = page.getByRole("combobox", { name: "Look" });
  const choose = async (name) => {
    await look.click();
    await page.getByRole("option", { name }).click();
  };
  await choose(system ? "Light" : "Dark");
  await page.waitForTimeout(300);
  assert.equal(await dark(), !system);
  await choose("Same as the system");
  await page.waitForTimeout(300);
  assert.equal(await dark(), system);
});

check("the hands over the canvas are the pictures of the app, in both looks", async ({ open, dataDir }) => {
  const item = (id, x, y, groupId) => {
    return { id, x, y, title: id, body: "", tags: [], groupId, createdAt: 1, updatedAt: 1 };
  };
  const board = {
    version: 1,
    notes: [item("One", 40, 60, null), item("Two", 360, 60, null), item("In", 40, 420, "g"), item("Card", 360, 420, "c")],
    groups: [{ id: "g", name: "Open", collapsed: false }, { id: "c", name: "Closed", collapsed: true }],
    arrows: [],
    deleted: [],
  };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));
  const { page, errors } = await open();
  await note(page, "One").waitFor();
  const blocked = await page.evaluateHandle(() => {
    const found = [];
    document.addEventListener("securitypolicyviolation", (event) => found.push(event.blockedURI));
    return found;
  });
  const cursor = (selector, part) =>
    page.locator(selector).first().evaluate((element, part) => getComputedStyle(element, part).cursor, part);
  const hands = { grab: new Set(), grabbing: new Set() };
  const expectHand = async (selector, kind, part) => {
    const value = await cursor(selector, part);
    // The active point is the same in both, so that nothing jumps.
    const [, url, name] = /^url\("(.+)"\) 16 18, (grab|grabbing)$/.exec(value) ?? [];
    assert.equal(name, kind, `${selector}: ${value.slice(0, 80)}`);
    hands[kind].add(url);
  };
  const pane = ".react-flow__pane";
  const node = (id) => `.react-flow__node[data-id="${id}"]`;
  const press = async (x, y) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 5, y, { steps: 2 });
    await page.mouse.move(x + 20, y, { steps: 3 });
  };
  const expectHands = async () => {
    await expectHand(pane, "grab", "::before");
    for (const selector of [node("One"), node("g"), node("c"), ".group-header"]) await expectHand(selector, "grab");
    for (const [selector, part] of [[node("One"), ".note-title"], [node("g"), "h3"], [node("c"), "h3"]]) {
      const box = await page.locator(selector).locator(part).first().boundingBox();
      await press(box.x + 5, box.y + 5);
      await expectHand(`${selector}.dragging`, "grabbing");
      // What counts is the hand of whatever is under the mouse. The frame of a group is under the notes.
      const over = await note(page, "Two").boundingBox();
      const start = { x: box.x + 25, y: box.y + 5 };
      for (const { x, y } of [start, { x: over.x + 60, y: over.y + 60 }, { x: 1100, y: 640 }, start]) {
        await page.mouse.move(x, y, { steps: 4 });
        const shown = await page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [x, y]);
        assert.match(shown, / 16 18, grabbing$/, `${selector} at ${x}, ${y}`);
      }
      await page.mouse.move(box.x + 5, box.y + 5);
      await page.mouse.up();
      await page.waitForTimeout(50);
      await expectHand(selector, "grab");
    }
    await press(1100, 640);
    await expectHand(`${pane}.dragging`, "grabbing", "::before");
    await page.mouse.move(1100, 640);
    await page.mouse.up();
    // A frame around several notes is pulled with Shift. Until it is finished the cursor is no hand.
    await page.keyboard.down("Shift");
    await page.mouse.move(1150, 80);
    await page.mouse.down();
    await page.mouse.move(600, 360, { steps: 5 });
    assert.equal(await cursor(`${pane}.selection`, "::before"), "pointer");
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expectHand(".react-flow__nodesselection-rect", "grab");
    await page.keyboard.press("Escape");
  };

  await expectHands();
  await page.getByRole("button", { name: /^Switch to the/ }).click();
  await expectHands();
  await note(page, "One").hover();
  assert.equal(await cursor(".react-flow__handle-right.connectionindicator"), "crosshair");
  await dragDot(page, "One", { x: 1100, y: 640 });
  await dragDot(page, "One", await note(page, "Two").boundingBox().then(({ x, y }) => ({ x: x + 60, y: y + 60 })));
  await expectCount(page, ".react-flow__edge", 1);
  await page.keyboard.press("Escape");
  await expectHands();
  assert.equal(await cursor(".toolbar button"), "pointer");

  // One picture for each hand, the same in both looks, and the page may load it.
  for (const urls of Object.values(hands)) {
    assert.equal(urls.size, 1);
    const size = await page.evaluate(async (url) => {
      const picture = new Image();
      picture.src = url;
      await picture.decode();
      return [picture.naturalWidth, picture.naturalHeight];
    }, [...urls][0]);
    assert.deepEqual(size, [32, 32]);
  }
  assert.notDeepEqual(hands.grab, hands.grabbing);
  assert.deepEqual(await blocked.jsonValue(), []);
  assert.deepEqual(errors, []);
});

const openSettings = (page) => page.getByRole("button", { name: "Settings" }).click();

check("notes can be exported to a zip file", async (t) => {
  const app = await t.open();
  const { page } = app;
  await addNoteAt(page, 450, 300, "Exported");
  await openSettings(page);
  const exportButton = page.getByRole("button", { name: "Export", exact: true });
  const result = page.getByRole("status", { name: "Export and import" });

  await exportButton.click();
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
  const today = date.map((part) => String(part).padStart(2, "0")).join("-");
  assert.match(app.windowMessage("file-name"), new RegExp(`^Postit Canvas ${today}(\\.zip)?$`));
  assert.equal(await exportButton.isDisabled(), true);
  app.windowMessage("cancel-file");
  await page.waitForFunction(() => !document.querySelector(".transfer button:disabled"));
  assert.equal(await result.innerText(), "");

  const path = join(t.dataDir, "copy.zip");
  await exportButton.click();
  app.windowMessage("choose-file", path);
  await result.getByText(path).waitFor();
  assert.ok(existsSync(path));
  assert.equal(existsSync(`${path}.unfinished`), false);
});

check("an exported file and an older copy can be imported", async (t) => {
  const app = await t.open();
  const { page } = app;
  const button = (name) => page.getByRole("button", { name, exact: true });
  const question = page.getByRole("dialog", { name: "Import notes" });
  await addNoteAt(page, 450, 300, "In the file");
  await openSettings(page);
  await button("Export").click();
  const path = join(t.dataDir, "copy.zip");
  app.windowMessage("choose-file", path);
  await page.getByText(path).waitFor();
  await button("Close").click();

  await note(page, "In the file").click();
  await page.keyboard.press("Delete");
  await addNoteAt(page, 700, 500, "Only here");
  await openSettings(page);
  await button("Import").click();
  app.windowMessage("choose-file", path);
  await question.getByText("has 1 note, saved on").waitFor();
  await button("Replace").click();
  await note(page, "In the file").waitFor();
  await expectCount(page, ".note", 1);
  await expectCount(page, "dialog[open]", 0);
  await page.keyboard.press("Control+z");
  await note(page, "Only here").waitFor();
  await expectCount(page, ".note", 1);

  // Adding brings the deleted note back beside the other one, and the second time nothing.
  const add = async (message) => {
    await openSettings(page);
    await button("Import").click();
    app.windowMessage("choose-file", path);
    await button("Add").click();
    await page.getByText(message).waitFor();
    await expectCount(page, ".note", 2);
  };
  await add("1 note added, 0 already there.");
  await add("0 notes added, 1 already there.");
  await page.keyboard.press("Control+z");
  await expectCount(page, ".note", 1);

  // The copy from right before the last import. Its name alone is enough in the folder
  // where the file window starts.
  const copies = readdirSync(join(t.dataDir, "backups"))
    .filter((name) => name.startsWith("before-import-"))
    .sort();
  assert.match(readFileSync(join(t.dataDir, "backups", copies.at(-1)), "utf8"), /Only here/);
  await note(page, "Only here").click();
  await page.keyboard.press("Delete");
  await openSettings(page);
  await button("Import an older copy").click();
  app.windowMessage("choose-file", copies.at(-1));
  await question.getByText(copies.at(-1)).waitFor();
  await button("Replace").click();
  await note(page, "Only here").waitFor();
  await note(page, "In the file").waitFor();

  writeFileSync(path, "PK, but not a zip file");
  await openSettings(page);
  await button("Import").click();
  app.windowMessage("choose-file", path);
  await page.getByText("The file is damaged.").waitFor();
  await expectCount(page, ".note", 2);
});

/** Ctrl+C with a clipboard of its own: what the app puts on it. The real clipboard is not used. */
const copySelected = (page) =>
  page.evaluate(() => {
    const data = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: data });
    (document.activeElement ?? document.body).dispatchEvent(event);
    return Object.fromEntries([...data.types].map((type) => [type, data.getData(type)]));
  });

/** Ctrl+V with these texts by their types on such a clipboard, and maybe a picture beside them. */
const pasteTexts = (page, texts, picture = null) =>
  page.evaluate(
    ([texts, picture]) => {
      const data = new DataTransfer();
      for (const [type, text] of Object.entries(texts)) data.setData(type, text);
      if (picture) {
        const bytes = Uint8Array.from(atob(picture), (letter) => letter.charCodeAt(0));
        data.items.add(new File([bytes], "image.png", { type: "image/png" }));
      }
      const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
      (document.activeElement ?? document.body).dispatchEvent(event);
    },
    [texts, picture && picture.toString("base64")],
  );

const middleOf = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });

function assertNear(box, place, message) {
  const middle = middleOf(box);
  const isNear = Math.abs(middle.x - place.x) < 2 && Math.abs(middle.y - place.y) < 2;
  assert.ok(isNear, `${message}: ${JSON.stringify(middle)}`);
}

const savedBoard = (dataDir) => JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8"));
const photoFiles = (dataDir) => readdirSync(join(dataDir, "photos")).sort();

/** The pictures of all photos on the canvas, by their sizes, once they are loaded. */
async function expectPictures(page, sizes) {
  const loaded = () =>
    page.locator(".photo-picture img").evaluateAll((all) =>
      all.map(({ naturalWidth: width, naturalHeight: height }) => `${width}x${height}`).sort(),
    );
  const wanted = JSON.stringify([...sizes].sort());
  for (let wait = 0; wait < 5000 && JSON.stringify(await loaded()) !== wanted; wait += 100) {
    await page.waitForTimeout(100);
  }
  assert.equal(JSON.stringify(await loaded()), wanted);
}

check("pictures are dropped, pasted and chosen, and each file is kept as it is", async ({ open, dataDir }) => {
  const { page, close } = await open();
  const files = {
    "turned.jpg": await drawPicture(page, { width: 800, height: 600, orientation: 6 }),
    "wide.png": await drawPicture(page, { width: 900, height: 300, type: "image/png", hue: 20 }),
    "tall.webp": await drawPicture(page, { width: 300, height: 600, type: "image/webp", hue: 90 }),
    // What a file is does not depend on its name.
    "moving.jpg": gif,
  };
  const named = (...names) => names.map((name) => ({ name, bytes: files[name] ?? Buffer.from("no picture") }));
  await giveFiles(page, "drop", named("turned.jpg", "letter.heic"), { x: 600, y: 300 });
  await page.getByText("1 photo added. Not a JPG, PNG, WebP or GIF picture: letter.heic.").waitFor();
  // The camera was held upright, and the middle is where the mouse was.
  await expectPictures(page, ["300x400"]);
  const box = await page.locator(".photo").boundingBox();
  assert.ok(Math.abs(box.x + box.width / 2 - 600) < 2 && Math.abs(box.y + box.height / 2 - 300) < 2);
  assert.ok(Math.abs(box.width - 240) < 1 && Math.abs(box.height - (10 + (220 * 4) / 3 + 44)) < 2);

  await giveFiles(page, "paste", named("wide.png"));
  await expectPictures(page, ["300x400", "400x133"]);
  await page.getByLabel("Picture files").setInputFiles(
    named("tall.webp", "moving.jpg").map(({ name, bytes }) => ({ name, mimeType: "", buffer: bytes })),
  );
  await page.getByText("2 photos added.").waitFor();
  // The same picture a second time needs no second file.
  await giveFiles(page, "drop", named("wide.png"), { x: 1100, y: 700 });
  await expectCount(page, ".photo", 5);
  await close();

  const { photos } = savedBoard(dataDir);
  assert.equal(photos.length, 5);
  assert.deepEqual(photos.map(({ file }) => file.split(".")[1]), ["jpg", "png", "webp", "gif", "png"]);
  assert.equal(photoFiles(dataDir).length, 4);
  for (const [index, bytes] of Object.values(files).entries()) {
    assert.ok(readFileSync(join(dataDir, "photos", photos[index].file)).equals(bytes), "byte for byte");
  }
});

check("notes and photos are copied to the mouse, and the picture stays as long as a copy needs it", async ({ open, dataDir }) => {
  const first = await open();
  const { page } = first;
  await addNoteAt(page, 450, 250, "Trip\nBeach");
  await addNoteAt(page, 800, 250, "Hotel");
  await dragDot(page, "Trip", { x: 800, y: 250 });
  const bytes = await drawPicture(page, {});
  await giveFiles(page, "drop", [{ name: "a.jpg", bytes }], { x: 500, y: 330 });
  await expectPictures(page, ["400x300"]);
  await page.keyboard.press("Escape");
  assert.deepEqual(await copySelected(page), {});
  // Text that is selected in a field belongs to it, and no longer counts when the field was left.
  await page.getByRole("searchbox").fill("Trip");
  await page.getByRole("searchbox").selectText();
  assert.deepEqual(await copySelected(page), {});
  await page.locator(".search .row", { hasText: "Trip" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  assert.equal((await copySelected(page))["text/plain"], "Trip\nBeach");
  await note(page, "Trip").click({ position: { x: 20, y: 20 } });
  await page.keyboard.down("Control");
  await note(page, "Hotel").click();
  await page.keyboard.up("Control");
  const copied = await copySelected(page);
  assert.equal(copied["text/plain"], "Trip\nBeach\n\nHotel");

  // Zoomed out, so that the place on the screen is not the one on the canvas.
  await page.mouse.move(700, 600);
  await page.mouse.wheel(0, 200);
  await page.waitForTimeout(300);
  await pasteTexts(page, copied);
  await expectCount(page, ".note", 4);
  await expectPictures(page, ["400x300", "400x300"]);
  const boxes = await page.locator(".react-flow__node.selected .note").evaluateAll((all) =>
    all.map((element) => element.getBoundingClientRect().toJSON()),
  );
  assert.equal(boxes.length, 2);
  const [left, right] = boxes.sort((a, b) => a.x - b.x);
  const all = { x: left.x, y: left.y, width: right.x + right.width - left.x, height: left.height };
  assertNear(all, { x: 700, y: 600 }, "the middle is at the mouse");

  await page.keyboard.press("Control+z");
  await expectCount(page, ".note", 2);
  await page.keyboard.press("Control+y");
  await page.keyboard.press("Escape");
  await note(page, "Trip").first().click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Delete");
  await expectCount(page, ".photo", 1);
  await first.close();
  assert.equal(photoFiles(dataDir).length, 1);

  // As after the month in Recently deleted, when no older copy has the original either.
  const board = savedBoard(dataDir);
  const [copy] = board.arrows;
  assert.deepEqual([board.arrows.length, copy.fromSide, copy.toSide], [1, "right", "bottom"]);
  assert.equal(board.deletedPhotos.length, 1);
  assert.equal(board.version, 3);
  writeFileSync(join(dataDir, "board.json"), JSON.stringify({ ...board, deleted: [], deletedPhotos: [] }));
  rmSync(join(dataDir, "backups"), { recursive: true, force: true });
  const second = await open();
  await expectPictures(second.page, ["400x300"]);
  await second.close();
  assert.equal(photoFiles(dataDir).length, 1);
});

check("a paste joins the open group below the mouse, and one beside the canvas comes to its middle", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 420, 250, "One");
  await addNoteAt(page, 950, 250, "Two");
  await addNoteAt(page, 500, 640, "Three");
  const copied = await copySelected(page);
  await note(page, "One").click();
  await page.keyboard.down("Control");
  await note(page, "Two").click();
  await page.keyboard.up("Control");
  await page.keyboard.press("Control+g");
  await page.keyboard.type("Trip");
  await page.keyboard.press("Enter");
  const frame = await page.locator(".group").boundingBox();

  await page.mouse.move(685, 260);
  await pasteTexts(page, copied);
  await page.getByText("Added to Trip").waitFor();
  assertNear(await note(page, "Three").last().boundingBox(), { x: 685, y: 260 }, "it stays at the mouse");
  const after = await page.locator(".group").boundingBox();
  assert.deepEqual([after.x, after.y, after.width], [frame.x, frame.y, frame.width]);

  await page.locator("#search").hover();
  await pasteTexts(page, { "text/plain": "Middle\r\nof the view" });
  const canvas = await page.locator(".canvas").boundingBox();
  assertNear(await note(page, "Middle").boundingBox(), middleOf(canvas), "the middle of the view");
  // Excel gives the cells as a picture too. A picture alone has no text beside it.
  await page.mouse.move(1000, 640);
  const picture = await drawPicture(page, { type: "image/png" });
  await pasteTexts(page, { "text/plain": "Cell\tB\r\n", "text/html": "<table></table>" }, picture);
  await note(page, "Cell").waitFor();
  await expectCount(page, ".note", 6);
  await expectCount(page, ".photo", 0);
  await pasteTexts(page, { "text/html": "<img>" }, picture);
  await expectCount(page, ".photo", 1);
});

check("a pasted picture lands at the mouse, and a note pasted there is seen beside it", async ({ open }) => {
  const { page } = await open();
  const picture = await drawPicture(page, { type: "image/png" });
  const photo = page.locator(".photo");
  await page.mouse.move(700, 400);
  await pasteTexts(page, {}, picture);
  await expectPictures(page, ["400x300"]);
  assertNear(await photo.boundingBox(), { x: 700, y: 400 }, "the picture is at the mouse");

  await page.mouse.move(750, 400);
  await pasteTexts(page, { "text/plain": "Beside" });
  await note(page, "Beside").waitFor();
  // A selected note lies above all others, so it is only behind the photo when it no longer is.
  await page.keyboard.press("Escape");
  const isSeen = await note(page, "Beside").evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    const corners = [[left + 5, top + 5], [right - 5, top + 5], [left + 5, bottom - 5], [right - 5, bottom - 5]];
    return corners.every(([x, y]) => element.contains(document.elementFromPoint(x, y)));
  });
  assert.ok(isSeen);
  const [from, to] = [await photo.boundingBox(), await note(page, "Beside").boundingBox()];
  assert.ok(Math.abs(to.x - from.x - from.width - 12) < 2, "it is right beside the photo");
});

check("selected text keeps Ctrl+C and Ctrl+V only until the canvas is clicked", async ({ open, dataDir }) => {
  writeFileSync(join(dataDir, "board.json"), "{ broken");
  const { page } = await open();
  const message = page.getByRole("alert").locator("p").first();
  await message.click({ clickCount: 3 });
  assert.ok(await page.evaluate(() => getSelection().toString()), "the message is selected");
  const picture = await drawPicture(page, { type: "image/png" });
  await pasteTexts(page, { "text/plain": "Too early" }, picture);
  await page.waitForTimeout(500);
  await expectCount(page, ".note, .photo", 0);
  await page.mouse.click(700, 500);
  await pasteTexts(page, { "text/plain": "From elsewhere" });
  await expectCount(page, ".note", 1);
  await message.click({ clickCount: 3 });
  await note(page, "From elsewhere").click();
  assert.equal((await copySelected(page))["text/plain"], "From elsewhere");
});

check("in an open note both keys belong to the field, and elsewhere its text is copied without empty signs", async ({ open }) => {
  const { page } = await open();
  await page.mouse.dblclick(500, 300);
  await page.keyboard.type("Plan");
  const text = textField(page);
  await text.click();
  await page.keyboard.type("milk ");
  await page.keyboard.press("Control+b");
  assert.equal(await text.inputValue(), "milk ****");
  assert.deepEqual(await copySelected(page), {});
  await pasteTexts(page, { "text/plain": "From elsewhere" });
  await expectCount(page, ".note", 1);
  assert.equal(await text.inputValue(), "milk ****");
  // A browser puts a pasted text in like this. Then the signs have something between them.
  await page.evaluate(() => document.execCommand("insertText", false, "and eggs"));
  assert.equal(await text.inputValue(), "milk **and eggs**");
  await page.keyboard.press("Control+z");
  assert.equal(await text.inputValue(), "milk ****");

  await page.getByRole("button", { name: "Undo" }).focus();
  assert.equal(await page.locator(".note.is-editing").count(), 1);
  const copied = await copySelected(page);
  assert.equal(copied["text/plain"], "Plan\nmilk ");
  await page.mouse.move(900, 500);
  await pasteTexts(page, copied);
  await expectCount(page, ".note", 2);
  await expectCount(page, ".note.is-editing", 0);
  assert.ok(!(await page.locator(".canvas").innerText()).includes("*"));
});

check("a text of a megabyte can be pasted without the app standing still", async ({ open }) => {
  const { page } = await open();
  await page.mouse.move(700, 400);
  const time = await page.evaluate(async () => {
    const data = new DataTransfer();
    data.setData("text/plain", `Long\n${"some words of a very long text\n".repeat(33_000)}`);
    const start = performance.now();
    document.body.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    for (let frame = 0; frame < 2; frame++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    return performance.now() - start;
  });
  await note(page, "Long").waitFor();
  assert.ok(time < 2000, `${Math.round(time)} ms`);
  await page.getByText("Saved", { exact: true }).waitFor();
});

check("a very long text can be opened and written on without the app standing still", async ({ open, dataDir }) => {
  const words = "Lorem **ipsum** dolor sit amet, *consectetur* adipiscing elit sed do eiusmod";
  const texts = {
    lines: (words + "\n").repeat(13_000),
    "one line": (words + " ").repeat(13_000),
    // Just short enough for the finished look.
    formatted: (words + " ").repeat(259),
  };
  const item = { y: 200, tags: [], groupId: null, createdAt: 1, updatedAt: 1 };
  const notes = Object.values(texts).map((body, index) => ({ ...item, id: "n" + index, x: 100 + index * 280, title: "Long", body }));
  writeFileSync(join(dataDir, "board.json"), JSON.stringify({ version: 1, notes, groups: [], arrows: [], deleted: [] }));
  const { page } = await open();
  await note(page, "Long").first().waitFor();
  await expectCount(page, ".long-text", 2);
  const drawn = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))));
  for (const [index, [name, body]] of Object.entries(texts).entries()) {
    const place = page.locator(`.react-flow__node[data-id="n${index}"] .note-body`);
    const closed = await place.boundingBox();
    const timed = async (what, act) => {
      const start = Date.now();
      await act();
      await drawn();
      // The slowest computer that this is for has a lot of time here. It is about texts that never open.
      assert.ok(Date.now() - start < 5000, `${name}: ${what} took ${Date.now() - start} ms`);
    };
    await timed("opening", () => page.mouse.dblclick(closed.x + 30, closed.y + 60));
    // Below it is the field for the tags.
    const { x, y, width } = await place.boundingBox();
    assert.deepEqual([x, y, width], [closed.x, closed.y, closed.width], "it stays at its place");
    await page.keyboard.press("Control+End");
    for (const key of ["x", "Enter", "y", "ArrowLeft", "Backspace"]) await timed(key, () => page.keyboard.press(key));
    // Backspace has joined the two lines again.
    const written = await textField(page).inputValue();
    assert.ok(written.startsWith(body) && written.endsWith("xy"), written.slice(-20));
    await timed("closing", () => page.keyboard.press("Escape"));
  }
});

check("a very long text has a button that copies it", async ({ open, dataDir }) => {
  const body = "**a** line\n".repeat(2_000);
  const item = { id: "a", x: 300, y: 200, title: "Long", tags: [], groupId: null, createdAt: 1, updatedAt: 1, body };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify({ version: 1, notes: [item], groups: [], arrows: [], deleted: [] }));
  const { page } = await open();
  const button = page.locator(".copy-button");
  await button.waitFor();
  // The browser gives the event, also with nothing selected. Stopped here, it leaves the clipboard of the computer alone.
  await page.evaluate(() => {
    window.events = [];
    window.addEventListener("copy", (event) => {
      window.events.push(event.isTrusted);
      if (event.isTrusted) event.stopImmediatePropagation();
    }, true);
  });
  const place = await button.boundingBox();
  await button.click();
  assert.deepEqual(await page.evaluate(() => window.events), [true]);
  await expectCount(page, ".react-flow__node.selected", 0);
  // From here on the page makes the event itself, with a clipboard of its own.
  await page.evaluate(() => {
    document.execCommand = () => {
      window.copied = new DataTransfer();
      const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData: window.copied });
      return document.activeElement.dispatchEvent(event);
    };
  });
  const copied = () => page.evaluate(() => {
    const all = [[...window.copied.types], window.copied.getData("text/plain")];
    window.copied = null;
    return all;
  });
  await button.click();
  assert.deepEqual(await copied(), [["text/plain"], body]);
  assert.equal(await button.innerText(), "Copied");
  await expectCount(page, ".note.is-editing", 0);

  const title = await note(page, "Long").boundingBox();
  await page.mouse.click(title.x + 30, title.y + 20);
  await expectCount(page, ".react-flow__node.selected", 1);
  await page.locator(".react-flow__node").focus();
  await page.keyboard.press("Tab");
  assert.ok(await button.evaluate((element) => element === document.activeElement), "Tab goes to the button");
  await page.keyboard.press("Enter");
  assert.equal((await copied())[1], body);
  await expectCount(page, ".note.is-editing", 0);

  await page.mouse.dblclick(place.x - 100, place.y + 60);
  await expectCount(page, ".note.is-editing", 1);
  assert.deepEqual(await button.boundingBox(), place, "the button stays at its place");
  await button.click();
  assert.equal((await copied())[1], body);
  await page.keyboard.press("Control+b");
  await page.keyboard.press("Control+i");
  assert.equal(await textField(page).inputValue(), body);
  assert.equal(await page.locator(".format-bar button:disabled").count(), 6);
});

check("a photo changes its size, gets a title and is shown large in full quality", async ({ open, dataDir }) => {
  const { page, close } = await open();
  const bytes = await drawPicture(page, { width: 3000, height: 2000 });
  await giveFiles(page, "drop", [{ name: "a.jpg", bytes }], { x: 500, y: 300 });
  await expectPictures(page, ["400x267"]);
  const photo = page.locator(".photo");
  const before = await photo.boundingBox();
  const corner = { x: before.x + before.width, y: before.y + before.height };
  await drag(page, corner, { x: corner.x + 300, y: corner.y + 20 });
  const after = await photo.boundingBox();
  assert.ok(Math.abs(after.width - before.width - 300) < 3, `${after.width} wide`);
  assert.ok(Math.abs((after.width - 20) / (after.height - 54) - 1.5) < 0.02, "the shape stays");
  assert.deepEqual([after.x, after.y], [before.x, before.y]);
  // On this size a larger version is drawn over the small one.
  await expectPictures(page, ["400x267", "1600x1067"]);
  await page.keyboard.press("Control+z");
  assert.equal((await photo.boundingBox()).width, before.width);

  await page.keyboard.press("Enter");
  await page.keyboard.type("Çiçek");
  await page.keyboard.press("Enter");
  await page.locator(".search .row-title", { hasText: "Çiçek" }).waitFor();
  const large = page.locator(".large-photo[open]");
  const middle = { x: before.x + 120, y: before.y + 80 };
  for (const shut of [() => page.keyboard.press("Escape"), () => page.mouse.click(700, 400), () => page.mouse.click(5, 5)]) {
    await page.mouse.dblclick(middle.x, middle.y);
    await large.waitFor();
    await page.waitForFunction(() => document.querySelector('.large-picture img[src*="/full/"]').naturalWidth === 3000);
    const { x, y, width, height } = await large.boundingBox();
    const size = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.ok(x >= 0 && y >= 0 && x + width <= size[0] && y + height <= size[1], "all of it is in the window");
    await shut();
    await expectCount(page, ".large-photo[open]", 0);
  }
  await close();
  assert.equal(savedBoard(dataDir).photos[0].title, "Çiçek");
});

check("a photo sticks to a note, and both are deleted and put back together", async ({ open, dataDir }) => {
  const { page, close } = await open();
  await addNoteAt(page, 450, 250, "Trip\n[]");
  const bytes = await drawPicture(page, {});
  await giveFiles(page, "drop", [{ name: "a.jpg", bytes }], { x: 950, y: 500 });
  const photo = page.locator(".photo");
  await photo.waitFor();
  await drag(page, { x: 950, y: 500 }, { x: 530, y: 330 });
  await page.getByText("Sticks to Trip").waitFor();
  const place = async () => {
    const [on, below] = [await photo.boundingBox(), await note(page, "Trip").boundingBox()];
    return [on.x - below.x, on.y - below.y].map(Math.round);
  };
  const stuck = await place();
  await drag(page, { x: 345, y: 170 }, { x: 445, y: 220 });
  assert.deepEqual(await place(), stuck);
  // The photo lies above the note, and what can be seen of the note works.
  const { x, y } = await photo.boundingBox();
  assert.ok(await photo.evaluate((element, [x, y]) => element.contains(document.elementFromPoint(x, y)), [x + 20, y + 20]));
  await page.mouse.dblclick(x - 20, y - 5);
  assert.equal(await page.locator(".is-aside").count(), 1);
  // Through the photo the mouse reaches the text field.
  await page.mouse.click(x + 40, y + 20);
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" more");
  await page.keyboard.press("Escape");
  await page.locator(".note", { hasText: "more" }).waitFor();

  await page.keyboard.press("Delete");
  await expectCount(page, ".photo, .note", 0);
  await page.getByText("Recently deleted", { exact: false }).first().click();
  assert.match(await page.locator(".recently-deleted").innerText(), /with 1 photo/);
  await page.getByRole("button", { name: "Restore Trip" }).click();
  await expectCount(page, ".photo", 1);
  await page.waitForTimeout(500);
  assert.deepEqual(await place(), stuck);

  await photo.locator(".photo-picture").click();
  await page.keyboard.press("Delete");
  await expectCount(page, ".note", 1);
  await expectPicturesInList(page, 1);
  await page.getByRole("button", { name: "Restore Untitled photo" }).click();
  await page.waitForTimeout(500);
  assert.deepEqual(await place(), stuck);

  const from = await photo.boundingBox();
  await drag(page, { x: from.x + 200, y: from.y + 150 }, { x: 1080, y: 620 });
  await close();
  const { photos, notes } = savedBoard(dataDir);
  assert.equal(photos[0].noteId, null);
  assert.equal(notes.length, 1);
});

async function expectPicturesInList(page, count) {
  await page.waitForFunction(
    (count) => {
      const pictures = [...document.querySelectorAll(".row-photo img")];
      return pictures.length === count && pictures.every(({ naturalWidth }) => naturalWidth > 0);
    },
    count,
    { timeout: 5000 },
  );
}

check("photos go into an export and come out of it on another computer", async (t) => {
  const first = await t.open();
  const files = [];
  for (const hue of [10, 200]) {
    files.push({ name: `${hue}.jpg`, bytes: await drawPicture(first.page, { width: 1200, height: 900, hue }) });
  }
  await giveFiles(first.page, "drop", files, { x: 600, y: 350 });
  await expectCount(first.page, ".photo", 2);
  // One of them is only in Recently deleted.
  await first.page.keyboard.press("Escape");
  await first.page.locator(".photo-picture").first().click();
  await first.page.keyboard.press("Delete");
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const path = join(t.dataDir, "copy.zip");
  await openSettings(first.page);
  await button(first.page, "Export").click();
  first.windowMessage("choose-file", path);
  await first.page.getByText(path).waitFor();
  await first.close();
  const kept = photoFiles(t.dataDir);

  // A computer without these photos.
  const zip = readFileSync(path);
  for (const name of readdirSync(t.dataDir)) {
    if (name !== "webview" && name !== "settings.json") rmSync(join(t.dataDir, name), { recursive: true });
  }
  writeFileSync(path, zip);
  const { page, windowMessage, close } = await t.open();
  await expectCount(page, ".photo", 0);
  const add = async (how, message) => {
    await openSettings(page);
    await button(page, "Import").click();
    windowMessage("choose-file", path);
    await page.getByText("has 1 photo, saved on").waitFor();
    await button(page, how).click();
    await page.getByText(message).waitFor();
  };
  await add("Add", "1 photo added, 0 already there. 1 photo added to Recently deleted.");
  await expectPictures(page, ["400x300"]);
  await add("Add", "0 notes added, 1 already there.");
  await add("Replace", "Your notes are replaced with 1 photo from the file");
  await expectPictures(page, ["400x300"]);
  await page.getByText("Recently deleted", { exact: false }).first().click();
  await expectPicturesInList(page, 1);
  await close();
  assert.deepEqual(photoFiles(t.dataDir), kept);
});

check("photos without their files are empty frames, and everything else works", async ({ open, dataDir }) => {
  const first = await open();
  const files = [];
  for (const hue of [10, 200]) files.push({ name: `${hue}.jpg`, bytes: await drawPicture(first.page, { hue }) });
  await giveFiles(first.page, "drop", files, { x: 600, y: 350 });
  await expectCount(first.page, ".photo", 2);
  await first.close();
  const [gone, broken] = savedBoard(dataDir).photos.map(({ file }) => join(dataDir, "photos", file));
  rmSync(gone);
  writeFileSync(broken, readFileSync(broken).subarray(0, 1000));

  const second = await open();
  const { page } = second;
  await expectCount(page, ".photo", 2);
  await expectCount(page, ".photo-missing", 2);
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.locator(".photo-picture").first().dblclick();
  await page.getByText("The picture file of this photo is missing or damaged.").waitFor();
  await page.keyboard.press("Escape");
  await addNoteAt(page, 1050, 650, "Still works");
  await second.close();
  const saved = savedBoard(dataDir);
  assert.deepEqual([saved.photos.length, saved.notes.length], [2, 1]);

  // The same picture again fills the frame.
  const third = await open();
  await giveFiles(third.page, "drop", [files[0]], { x: 1050, y: 250 });
  await expectCount(third.page, ".photo", 3);
  await expectCount(third.page, ".photo-missing", 1);
});

check("an import repairs a damaged picture file of the same length", async (t) => {
  const app = await t.open();
  const bytes = await drawPicture(app.page, {});
  await giveFiles(app.page, "drop", [{ name: "a.jpg", bytes }], { x: 700, y: 350 });
  await expectPictures(app.page, ["400x300"]);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const zip = join(t.dataDir, "copy.zip");
  await openSettings(app.page);
  await button(app.page, "Export").click();
  app.windowMessage("choose-file", zip);
  await app.page.getByText(zip).waitFor();
  await app.close();
  const plain = join(t.dataDir, "plain.json");
  copyFileSync(join(t.dataDir, "board.json"), plain);
  const picture = join(t.dataDir, "photos", photoFiles(t.dataDir)[0]);

  const empty = "1 photo is an empty frame, because its picture file is missing.";
  const cases = [
    { how: "Add", path: zip, isRepaired: true },
    { how: "Replace", path: zip, isRepaired: true },
    { how: "Add", path: plain, isRepaired: false },
  ];
  for (const { how, path, isRepaired } of cases) {
    const damaged = Buffer.from(bytes);
    damaged[damaged.length >> 1] ^= 0xff;
    writeFileSync(picture, damaged);
    const { page, windowMessage, close } = await t.open();
    await expectCount(page, ".photo-missing", 1);
    await openSettings(page);
    await button(page, "Import").click();
    windowMessage("choose-file", path);
    await page.getByText("has 1 photo, saved on").waitFor();
    await expectCount(page, 'dialog[open] :text("The picture files of 1 photo are not there")', isRepaired ? 0 : 1);
    await button(page, how).click();
    await expectCount(page, "dialog[open]", 0);
    await page.locator(".toast").waitFor();
    assert.equal((await page.locator(".toast").innerText()).includes(empty), !isRepaired);
    if (isRepaired) await expectPictures(page, ["400x300"]);
    else await expectCount(page, ".photo-missing", 1);
    await close();
    assert.ok(readFileSync(picture).equals(isRepaired ? bytes : damaged));
  }
});

check("a file is only taken by the canvas, and never opened by the window", async ({ open }) => {
  const { page } = await open();
  const bytes = await drawPicture(page, {});
  const url = page.url();
  for (const selector of ["#search", ".toolbar .save-state"]) {
    const { x, y, width, height } = await page.locator(selector).boundingBox();
    await giveFiles(page, "drop", [{ name: "a.jpg", bytes }], { x: x + width / 2, y: y + height / 2 });
  }
  await page.locator("#search").focus();
  await giveFiles(page, "paste", [{ name: "a.jpg", bytes }]);
  await page.waitForTimeout(500);
  await expectCount(page, ".photo", 0);
  assert.equal(page.url(), url);
  // The page may show its own photos, and nothing else of the computer.
  const isShown = (source) =>
    page.evaluate(
      (source) =>
        new Promise((done) => {
          const picture = new Image();
          picture.onload = () => done(true);
          picture.onerror = () => done(false);
          picture.src = source;
        }),
      source,
    );
  for (const name of ["../board.json", "..%2Fboard.json", "settings.json", "%2e%2e%5cboard.json"]) {
    assert.equal(await isShown(`http://photo.localhost/full/${name}`), false, name);
  }
});

check("saved notes survive a crash", async ({ open, dataDir }) => {
  const first = await open();
  await addNoteAt(first.page, 450, 300, "Before the crash");
  await first.page.getByText("Saved", { exact: true }).waitFor();
  await first.kill();
  JSON.parse(readFileSync(join(dataDir, "board.json"), "utf8"));

  const second = await open();
  await note(second.page, "Before the crash").waitFor();
  // Notes that nobody has touched since the start can be connected too.
  await addNoteAt(second.page, 850, 600, "New");
  await dragDot(second.page, "Before the crash", { x: 850, y: 600 });
  await second.page.getByText("Arrow from Before the crash to New").waitFor();
  assert.equal(await second.page.getByRole("alert").count(), 0);
});

check("a damaged file is reported, kept and replaced by the good copy", async ({ open, dataDir }) => {
  const first = await open();
  await addNoteAt(first.page, 450, 300, "Old copy");
  await first.page.getByText("Saved", { exact: true }).waitFor();
  await addNoteAt(first.page, 700, 300, "Newer");
  await first.close();
  writeFileSync(join(dataDir, "board.json"), "{ broken");

  const second = await open();
  await note(second.page, "Old copy").waitFor();
  assert.match(await second.page.getByRole("alert").innerText(), /damaged/);
  const damaged = readdirSync(dataDir).find((name) => name.startsWith("board-damaged"));
  assert.equal(readFileSync(join(dataDir, damaged), "utf8"), "{ broken");
});

check("a failed save is shown and stops the window from closing", async ({ open, dataDir }) => {
  const { page, askToClose } = await open();
  // A folder where the temporary file goes makes every save fail.
  mkdirSync(join(dataDir, "board.json.unfinished"));
  await addNoteAt(page, 450, 300, "Not on the disk yet");
  await page.getByText("Your latest changes are not saved.").waitFor();
  askToClose();
  await page.getByRole("dialog", { name: "Changes are not saved" }).waitFor();

  rmdirSync(join(dataDir, "board.json.unfinished"));
  await page.getByRole("button", { name: "Keep open" }).click();
  await page.getByText("Saved", { exact: true }).waitFor({ timeout: 10_000 });
});

check("a file from a newer version is left alone", async ({ open, dataDir }) => {
  const newer = JSON.stringify({ version: 99, notes: "different" });
  writeFileSync(join(dataDir, "board.json"), newer);
  const { page, close } = await open({ waitFor: ".cannot-open" });
  assert.match(await page.getByRole("alert").innerText(), /newer version/);
  await close();
  assert.equal(readFileSync(join(dataDir, "board.json"), "utf8"), newer);
});

console.log(
  hidden
    ? "The app runs out of sight. Only a click on the tray icon is not checked this way.\n" +
        "To check that too, in visible windows: npm run check:window -- --visible"
    : "The app opens in visible windows and takes the focus.",
);
let failed = 0;
for (const { name, run } of checks) {
  const dataDir = makeDataDir();
  const apps = [];
  const open = async ({ waitFor = ".react-flow__pane" } = {}) => {
    const app = await startApp({ exe, dataDir, hidden });
    apps.push(app);
    await app.page.waitForSelector(waitFor);
    return app;
  };
  try {
    const setSettings = (settings) =>
      writeFileSync(join(dataDir, "settings.json"), JSON.stringify(settings));
    await run({ open, dataDir, setSettings, startAgain: () => startAgain({ exe, dataDir, hidden }) });
    const errors = apps.flatMap((app) => app.errors);
    assert.deepEqual(errors, [], "the page logged errors");
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n${error.stack}`);
  } finally {
    for (const app of apps) if (!app.hasExited()) await app.kill();
    await removeDataDir(dataDir);
  }
}
await removeDataDir(exeDir);
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
