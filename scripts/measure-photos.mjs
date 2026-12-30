// Measures the release app with 500 photos of 12 megapixels, out of sight.
// The pictures are made here. Out of sight Windows puts no frames on a screen, so the
// times between frames only say how busy the page is, not what somebody would see.
//
// What is to be reached: at 100 % all pictures in view within half a second, no more than
// 20 ms between two frames when the canvas moves, and never more than 600 MB of memory
// once the small versions are there.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { giveFiles } from "./pictures.mjs";
import { findExe, makeDataDir, removeDataDir, startApp } from "./real-app.mjs";

const PHOTOS = 500;
const COLUMNS = 25;
const PIXELS = { width: 4000, height: 3000 };
const DURATION_MS = 2500;
const SIZE = { width: 1200, height: 800 };

const exe = findExe("release");
const dataDir = makeDataDir();
const photosDir = join(dataDir, "photos");
let app;

/** Opens the app at a place of the canvas and waits until every picture in view is there. */
async function open(viewport) {
  if (app) await app.kill();
  const started = performance.now();
  app = await startApp({ exe, dataDir, hidden: true });
  await app.page.locator(".canvas, .cannot-open").waitFor();
  const appears = performance.now() - started;
  await app.page.setViewportSize(SIZE);
  if (viewport) await goTo(viewport);
  return Math.round(appears);
}

async function goTo(viewport, wait = true) {
  const { page } = app;
  await page.evaluate((value) => localStorage.setItem("viewport", JSON.stringify(value)), viewport);
  const started = performance.now();
  await page.reload();
  await page.locator(".photo").first().waitFor();
  if (!wait) return;
  await page.waitForFunction(
    () => {
      const all = [...document.querySelectorAll(".photo-picture")];
      return all.every((place) => [...place.querySelectorAll("img")].some(({ naturalWidth }) => naturalWidth > 0));
    },
    undefined,
    { timeout: 600_000, polling: 100 },
  );
  return Math.round(performance.now() - started);
}

/** What the app and all processes of its web view take for themselves, in megabytes. */
function memory() {
  const script = `
    $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, PrivatePageCount
    $found = @{ ${app.pid} = $true }
    do {
      $before = $found.Count
      foreach ($p in $all) { if ($found[[int]$p.ParentProcessId]) { $found[[int]$p.ProcessId] = $true } }
    } while ($found.Count -gt $before)
    ($all | Where-Object { $found[[int]$_.ProcessId] } | Measure-Object PrivatePageCount -Sum).Sum`;
  const bytes = execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8", windowsHide: true });
  return Math.round(Number(bytes) / 1024 ** 2);
}

/** Moves the pressed mouse in circles and records the time between the frames in the page. */
async function dragCanvas(name) {
  const { page } = app;
  const from = { x: 700, y: 300 };
  // Between the photos, where the mouse takes the canvas.
  const free = await page.evaluate(({ x, y }) => {
    for (let step = 0; step < 300; step++) {
      const place = { x: x + step, y: y + step };
      if (document.elementFromPoint(place.x, place.y)?.classList.contains("react-flow__pane")) return place;
    }
    return null;
  }, from);
  if (!free) throw new Error("there is no free place on the canvas");
  await page.mouse.move(free.x, free.y);
  await page.mouse.down();
  await page.evaluate(() => {
    const record = (window.record = { frames: [], last: performance.now() });
    const tick = (now) => {
      record.frames.push(now - record.last);
      record.last = now;
      record.next = requestAnimationFrame(tick);
    };
    record.next = requestAnimationFrame(tick);
  });
  const start = performance.now();
  let most = 0;
  for (let time = 0; time < DURATION_MS; time = performance.now() - start) {
    await page.mouse.move(free.x + 300 * Math.sin(time / 400), free.y + 200 * (1 - Math.cos(time / 400)));
    most = Math.max(most, await page.locator(".photo").count());
  }
  const frames = await page.evaluate(() => {
    cancelAnimationFrame(window.record.next);
    return window.record.frames.slice(2).sort((a, b) => a - b);
  });
  await page.mouse.up();
  const at = (share) => frames[Math.min(frames.length - 1, Math.floor(frames.length * share))].toFixed(1);
  console.log(`${name}: median ${at(0.5)} ms, 95 % ${at(0.95)} ms, longest ${at(1)} ms, up to ${most} photos drawn`);
}

try {
  await open();
  console.log(`without photos: ${memory()} MB`);

  // One picture with the noise of a camera. Each photo gets a different comment, so each is a file of its own.
  const picture = Buffer.from(
    await app.page.evaluate(async ({ width, height }) => {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext("2d");
      const pixels = context.createImageData(width, height);
      for (let index = 0; index < pixels.data.length; index += 4) {
        const x = (index / 4) % width;
        const light = 90 + (x / width) * 80 + Math.random() * 28;
        pixels.data.set([light, light * 0.9, light * 0.7, 255], index);
      }
      context.putImageData(pixels, 0, 0);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
      let text = "";
      for (let at = 0; at < bytes.length; at += 30_000) text += String.fromCharCode(...bytes.subarray(at, at + 30_000));
      return btoa(text);
    }, PIXELS),
    "base64",
  );
  const numbered = (index) => {
    const comment = Buffer.from(`photo ${String(index).padStart(6, "0")}`);
    const head = Buffer.from([0xff, 0xfe, 0, comment.length + 2]);
    return Buffer.concat([picture.subarray(0, 2), head, comment, picture.subarray(2)]);
  };

  const added = 10;
  const files = Array.from({ length: added }, (_, index) => ({ name: `${index}.jpg`, bytes: numbered(1000 + index) }));
  // Measured in the page, because it takes long to bring the files there from here.
  await app.page.evaluate((count) => {
    window.took = new Promise((done) => {
      window.addEventListener("drop", () => {
        const started = performance.now();
        const watch = new MutationObserver(() => {
          if (document.querySelectorAll(".photo").length === count) done(performance.now() - started);
        });
        watch.observe(document.body, { childList: true, subtree: true });
      }, { capture: true });
    });
  }, added);
  // Far away, so that all of them are in view.
  await app.page.keyboard.press("Control+-");
  await app.page.keyboard.press("Control+-");
  await app.page.keyboard.press("Control+-");
  await giveFiles(app.page, "drop", files, { x: 700, y: 400 });
  const took = await app.page.evaluate(() => window.took);
  const size = (picture.length / 1024 ** 2).toFixed(1);
  console.log(`adding: ${Math.round(took / added)} ms for each photo of ${size} MB`);
  await app.kill();
  app = null;

  rmSync(join(dataDir, "previews"), { recursive: true, force: true });
  rmSync(photosDir, { recursive: true, force: true });
  mkdirSync(photosDir);
  const photos = Array.from({ length: PHOTOS }, (_, index) => {
    const bytes = numbered(index);
    const file = `${createHash("sha256").update(bytes).digest("hex")}.jpg`;
    writeFileSync(join(photosDir, file), bytes);
    return {
      id: `photo-${index}`,
      x: (index % COLUMNS) * 290,
      y: Math.floor(index / COLUMNS) * 270,
      ...{ width: 240, file, pixelWidth: PIXELS.width, pixelHeight: PIXELS.height },
      ...{ title: `Photo ${index}`, groupId: null, noteId: null, createdAt: 1 },
    };
  });
  const board = { version: 3, notes: [], groups: [], arrows: [], deleted: [], photos, deletedPhotos: [] };
  writeFileSync(join(dataDir, "board.json"), JSON.stringify(board));

  const near = { x: 20, y: 20, zoom: 1 };
  const all = { x: 10, y: 10, zoom: 0.12 };
  await open();
  console.log(`first time at 100 %: all pictures in view after ${await goTo(near)} ms, ${memory()} MB`);
  await goTo(all, false);
  await dragCanvas("moving the canvas while small versions are made");
  console.log(`first time with all ${PHOTOS} in view: ${await goTo(all)} ms, ${memory()} MB`);
  const previews = readdirSync(join(dataDir, "previews"));
  const bytes = previews.reduce((sum, name) => sum + statSync(join(dataDir, "previews", name)).size, 0);
  console.log(`${previews.length} small versions, ${(bytes / 1024 ** 2).toFixed(0)} MB on the disk`);

  console.log(`\nstart: the canvas is there after ${await open()} ms`);
  console.log(`at 100 %: all pictures in view after ${await goTo(near)} ms, ${memory()} MB`);
  await dragCanvas("moving the canvas at 100 %");
  console.log(`after that ${memory()} MB`);
  console.log(`all ${PHOTOS} in view: after ${await goTo(all)} ms, ${memory()} MB`);
  await dragCanvas("moving the canvas with all of them");
  console.log(`after that ${memory()} MB`);
  await goTo({ x: 20, y: 20, zoom: 2 });
  await app.page.waitForTimeout(3000);
  console.log(`at 200 %, with larger versions: ${memory()} MB`);
  if (app.errors.length) throw new Error(app.errors.join("\n"));
} finally {
  if (app) await app.kill();
  await removeDataDir(dataDir);
}
