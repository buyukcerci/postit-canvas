// Starts the built app and connects to its page, for checks in the real window.
// The debugging port exists only for the started process: it is passed through
// the environment and is not part of the app or its configuration. Windows only,
// because WebView2 is the only one of the system web views that offers this.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const messagesScript = fileURLToPath(new URL("window-messages.ps1", import.meta.url));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function findExe(profile) {
  const target = process.env.CARGO_TARGET_DIR ?? resolve("src-tauri/target");
  const exe = join(target, profile, "postit-canvas.exe");
  if (!existsSync(exe)) throw new Error(`${exe} is missing, build the app first (see README)`);
  return exe;
}

/** An empty data folder. In it the close button ends the app, unless other settings are given. */
export function makeDataDir(settings = { closeToTray: false }) {
  const dir = mkdtempSync(join(tmpdir(), "postit-canvas-check-"));
  writeFileSync(join(dir, "settings.json"), JSON.stringify(settings));
  return dir;
}

export async function removeDataDir(dir) {
  // WebView2 releases its files a moment after the app has ended.
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await sleep(250);
    }
  }
}

function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** Starts the app while it is already running and returns the exit code of the second start. */
export function startAgain({ exe, dataDir }) {
  return new Promise((done, fail) => {
    const env = { ...process.env, POSTIT_CANVAS_DATA_DIR: dataDir };
    const child = spawn(exe, [], { stdio: "ignore", env });
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error("the second start keeps running"));
    }, 10_000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      done(code);
    });
  });
}

export async function startApp({ exe, dataDir }) {
  const port = await freePort();
  const child = spawn(exe, [], {
    stdio: "ignore",
    env: {
      ...process.env,
      POSTIT_CANVAS_DATA_DIR: dataDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
  });
  const exited = new Promise((done) => child.once("exit", done));

  let browser;
  for (let attempt = 0; !browser; attempt++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        // Otherwise Playwright tells the page that the system is light.
        noDefaults: true,
      });
    } catch (error) {
      if (attempt === 60 || child.exitCode !== null) {
        child.kill();
        throw error;
      }
      await sleep(250);
    }
  }
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  const errors = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(String(error)));

  // The same as a click on the X of the window.
  const askToClose = () =>
    execFileSync("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });

  /** See window-messages.ps1. */
  const windowMessage = (action) =>
    execFileSync(
      "powershell",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", messagesScript, String(child.pid), action],
      { encoding: "utf8" },
    ).trim();

  const waitForEnd = async () => {
    const ended = await Promise.race([exited.then(() => true), sleep(10_000).then(() => false)]);
    if (!ended) {
      child.kill();
      throw new Error("the app did not end within 10 seconds");
    }
  };

  return {
    page,
    windowMessage,
    isVisible: () => windowMessage("is-visible") === "True",
    waitForEnd,
    askToClose,
    errors,
    pid: child.pid,
    hasExited: () => child.exitCode !== null || child.signalCode !== null,
    /** Closes the window and waits for the end of the app. */
    async close() {
      askToClose();
      await waitForEnd();
    },
    /** Ends the process at once, like a crash. */
    async kill() {
      child.kill();
      await exited;
    },
  };
}
