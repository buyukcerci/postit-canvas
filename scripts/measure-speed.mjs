// Measures how smooth the release app is with 1,000 notes, in its real window.
// Every line shows the time between two frames while the mouse does something.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { findExe, makeDataDir, removeDataDir, startApp } from "./real-app.mjs";

const NOTES = 1000;
const COLUMNS = 40;
const STEP = { x: 290, y: 270 };
const DURATION_MS = 2500;

/** 1,000 notes in a grid: 300 of them in 30 groups (5 collapsed), 600 arrows. */
function makeBoard() {
  const notes = Array.from({ length: NOTES }, (_, index) => {
    const row = Math.floor(index / COLUMNS);
    const column = index % COLUMNS;
    const pair = Math.floor(row / 2);
    // The first twelve rows are cut into groups of 5 x 2 notes, with some space around each.
    const inGroup = pair < 6 && column < 25;
    return {
      id: `note-${index}`,
      x: column * STEP.x + Math.floor(column / 5) * 60,
      y: row * STEP.y + pair * 60,
      title: `Note ${index}`,
      body: "Some text that takes a few lines, as in a real note.\n".repeat((index % 4) + 1),
      tags: [`tag-${index % 12}`, "all"],
      groupId: inGroup ? `group-${pair * 5 + Math.floor(column / 5)}` : null,
      createdAt: 1,
      updatedAt: 1,
    };
  });
  const groups = Array.from({ length: 30 }, (_, index) => ({
    id: `group-${index}`,
    name: `Group ${index}`,
    collapsed: index % 6 === 5,
  }));
  const arrows = Array.from({ length: 600 }, (_, index) => ({
    id: `arrow-${index}`,
    from: `note-${index}`,
    to: `note-${index + (index % 3 === 0 ? COLUMNS : 1)}`,
    directed: index % 4 !== 0,
  }));
  return { version: 1, notes, groups, arrows, deleted: [] };
}

// Out of sight Windows does not put the frames on a screen, and the times would mean something else.
console.log("The app opens in a visible window. Leave the mouse and keyboard alone until it closes.");
const dataDir = makeDataDir();
writeFileSync(join(dataDir, "board.json"), JSON.stringify(makeBoard()));
const started = performance.now();
const app = await startApp({ exe: findExe("release"), dataDir });
const { page } = app;

async function lookAt(viewport) {
  await page.evaluate((value) => localStorage.setItem("viewport", JSON.stringify(value)), viewport);
  await page.reload();
  await page.locator(".react-flow__node").first().waitFor();
  await page.waitForTimeout(800);
}

/** Runs `act` again and again for a while and records every frame in the page. */
async function measure(name, act) {
  await page.evaluate(() => {
    const record = { frames: [], last: performance.now(), next: 0 };
    const tick = (now) => {
      record.frames.push(now - record.last);
      record.last = now;
      record.next = requestAnimationFrame(tick);
    };
    record.next = requestAnimationFrame(tick);
    window.record = record;
  });
  const start = performance.now();
  for (let passed = 0; passed < DURATION_MS; passed = performance.now() - start) await act(passed);
  const { frames, visible } = await page.evaluate(() => {
    cancelAnimationFrame(window.record.next);
    return { frames: window.record.frames.slice(2), visible: document.visibilityState };
  });
  if (visible !== "visible") throw new Error("the window was hidden, the numbers mean nothing");
  frames.sort((a, b) => a - b);
  const at = (share) => frames[Math.min(frames.length - 1, Math.floor(frames.length * share))];
  const slow = frames.filter((time) => time > 25).length;
  const ms = (value) => value.toFixed(1).padStart(7);
  console.log(
    `${name.padEnd(28)}${ms(at(0.5))}${ms(at(0.95))}${ms(at(0.99))}${ms(at(1))}` +
      `${((100 * slow) / frames.length).toFixed(1).padStart(8)} %${String(frames.length).padStart(8)}`,
  );
}

/** Moves the pressed mouse in circles that start at a place. */
async function dragAround(name, from, radius) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await measure(name, (time) =>
    page.mouse.move(
      from.x + radius * Math.sin(time / 400),
      from.y + radius * (1 - Math.cos(time / 400)),
    ),
  );
  await page.mouse.up();
  await page.waitForTimeout(300);
}

const boxOf = (id) => page.locator(`[data-id="${id}"]`).first().boundingBox();
const middle = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

function shownElements() {
  return page.locator(".react-flow__node").evaluateAll((nodes) => {
    const canvas = document.querySelector(".canvas").getBoundingClientRect();
    return nodes.filter((node) => {
      const box = node.getBoundingClientRect();
      return (
        box.right > canvas.left &&
        box.left < canvas.right &&
        box.bottom > canvas.top &&
        box.top < canvas.bottom
      );
    }).length;
  });
}

/** Puts a note in the middle of the canvas at a zoom. */
async function centerNote(index, zoom) {
  const { x, y } = makeBoard().notes[index];
  const canvas = await page.locator(".canvas").boundingBox();
  await lookAt({
    x: canvas.width / 2 - (x + 120) * zoom,
    y: canvas.height / 2 - (y + 100) * zoom,
    zoom,
  });
}

try {
  await page.locator(".react-flow__node").first().waitFor();
  console.log(`first notes visible after ${Math.round(performance.now() - started)} ms`);
  console.log(`\n${"ms between frames".padEnd(28)} median    95%    99%    max  > 25 ms  frames`);
  await measure("nothing happens", () => page.waitForTimeout(20));

  // Free of groups and with arrows on both sides.
  const target = 538;
  for (const zoom of [1, 0.4, 0.1]) {
    await centerNote(target, zoom);
    console.log(`\nzoom ${zoom * 100} %, ${await shownElements()} notes and groups in the window`);

    // The canvas is free at the corner between four notes.
    const box = await boxOf(`note-${target}`);
    const gap = { x: box.x + box.width + 25 * zoom, y: box.y + box.height + 35 * zoom };
    await dragAround("drag the canvas", gap, 200);
    await centerNote(target, zoom);

    await page.mouse.move(gap.x, gap.y);
    await measure("zoom with the wheel", async (time) => {
      await page.mouse.wheel(0, Math.floor(time / 500) % 2 ? -30 : 30);
      await page.waitForTimeout(12);
    });
    await centerNote(target, zoom);
    await dragAround("drag a note with arrows", middle(await boxOf(`note-${target}`)), 100);
  }

  await lookAt({ x: 60, y: 20, zoom: 0.4 });
  console.log(`\nzoom 40 %, ${await shownElements()} notes and groups in the window`);
  const header = await page.locator('[data-id="group-0"] h3').boundingBox();
  await dragAround("drag a group of 10 notes", middle(header), 100);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+a");
  await dragAround("drag all notes", middle(await boxOf("note-0")), 100);

  console.log("\nzoom 100 %");
  await centerNote(target, 1);
  await page.keyboard.press("n");
  const title = page.getByLabel("Title", { exact: true });
  await title.and(page.locator(":focus")).waitFor();
  let typed = "";
  await measure("write in a note", async () => {
    await page.keyboard.type("a");
    typed += "a";
    await page.waitForTimeout(40);
  });
  if ((await title.inputValue()) !== typed) throw new Error("the text did not arrive in the note");
  if (app.errors.length) throw new Error(app.errors.join("\n"));
} finally {
  await app.kill();
  await removeDataDir(dataDir);
}
