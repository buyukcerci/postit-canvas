// Clicks through the app in its real window, for what the tests in jsdom cannot see.
import assert from "node:assert/strict";
import { findExe, makeDataDir, removeDataDir, startApp } from "./real-app.mjs";

const exe = findExe("debug");
const checks = [];
const check = (name, run) => checks.push({ name, run });

const note = (page, title) => page.locator(".note", { hasText: title });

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
}

check("notes can be made, dragged, looked around and deleted", async ({ open }) => {
  const { page } = await open();
  await addNoteAt(page, 300, 300, "Groceries\nMilk\nEggs");
  await addNoteAt(page, 700, 300, "Second");

  const before = await note(page, "Second").boundingBox();
  await drag(page, { x: 700, y: 300 }, { x: 760, y: 420 });
  const after = await note(page, "Second").boundingBox();
  assert.ok(Math.abs(after.x - before.x - 60) < 3 && Math.abs(after.y - before.y - 120) < 3);

  // Dragging the canvas moves both notes on the screen.
  const still = await note(page, "Groceries").boundingBox();
  await drag(page, { x: 200, y: 600 }, { x: 260, y: 640 });
  const panned = await note(page, "Groceries").boundingBox();
  assert.ok(Math.abs(panned.x - still.x - 60) < 3 && Math.abs(panned.y - still.y - 40) < 3);

  await page.mouse.move(600, 650);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(300);
  assert.ok((await note(page, "Groceries").boundingBox()).width < 235, "the wheel zooms out");

  await note(page, "Second").click();
  await page.keyboard.press("Delete");
  assert.equal(await page.locator(".note").count(), 1);
});

let failed = 0;
for (const { name, run } of checks) {
  const dataDir = makeDataDir();
  const apps = [];
  const open = async (options = {}) => {
    const app = await startApp({ exe, dataDir, ...options });
    apps.push(app);
    await app.page.waitForSelector(".react-flow__pane");
    return app;
  };
  try {
    await run({ open, dataDir });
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
console.log(failed ? `${failed} of ${checks.length} failed` : `all ${checks.length} passed`);
process.exit(failed ? 1 : 0);
