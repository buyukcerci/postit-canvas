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
const desktopScript = fileURLToPath(new URL("hidden-desktop.ps1", import.meta.url));
const DESKTOP = "postit-canvas-check";
// A thread that has a window cannot go to another desktop, and without -MTA PowerShell may make one.
const scriptArgs = ["-MTA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File"];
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

/** Starts the program, with `hidden` on a desktop that nobody sees. See hidden-desktop.ps1. */
function launch(exe, env, hidden) {
  if (!hidden) {
    const child = spawn(exe, [], { stdio: "ignore", env });
    return { child, kill: () => child.kill() };
  }
  const args = [...scriptArgs, desktopScript, exe, DESKTOP];
  // Without a console of its own, Ctrl+C would end the script but not the program.
  const child = spawn("powershell", args, {
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
    env,
  });
  return { child, kill: () => child.stdin.end() };
}

/** Starts the app while it is already running and returns the exit code of the second start. */
export function startAgain({ exe, dataDir, hidden = false }) {
  return new Promise((done, fail) => {
    const { child, kill } = launch(exe, { ...process.env, POSTIT_CANVAS_DATA_DIR: dataDir }, hidden);
    const timer = setTimeout(() => {
      kill();
      fail(new Error("the second start keeps running"));
    }, 10_000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      done(code);
    });
  });
}

/** With `hidden` the app is not on the screen and never takes the focus. */
export async function startApp({ exe, dataDir, hidden = false }) {
  const port = await freePort();
  const env = {
    ...process.env,
    POSTIT_CANVAS_DATA_DIR: dataDir,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  };
  if (hidden) {
    // Otherwise the page may stop drawing, because nobody can see it.
    env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS +=
      " --disable-backgrounding-occluded-windows --disable-renderer-backgrounding";
  }
  const { child, kill } = launch(exe, env, hidden);
  const exited = new Promise((done) => child.once("exit", done));
  const pid = hidden
    ? await new Promise((done, fail) => {
        child.stdout.once("data", (text) => done(Number(text)));
        child.once("exit", () => fail(new Error("the app could not be started")));
      })
    : child.pid;

  let browser;
  for (let attempt = 0; !browser; attempt++) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        // Otherwise Playwright tells the page that the system is light.
        noDefaults: true,
      });
    } catch (error) {
      if (attempt === 60 || child.exitCode !== null) {
        kill();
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

  /** See window-messages.ps1. */
  const windowMessage = (action, path) => {
    const args = [...scriptArgs, messagesScript, String(pid), action];
    if (hidden) args.push("-Desktop", DESKTOP);
    if (path) args.push("-Path", path);
    return execFileSync("powershell", args, { encoding: "utf8", windowsHide: true }).trim();
  };

  // The same as a click on the X of the window. "taskkill" would ask any window of the process,
  // also one that Windows itself has put there for its input methods, and then nothing happens.
  const askToClose = () => void (hidden ? child.stdin.write("c") : windowMessage("close"));

  const waitForEnd = async () => {
    const ended = await Promise.race([exited.then(() => true), sleep(10_000).then(() => false)]);
    if (!ended) {
      kill();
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
    pid,
    hasExited: () => child.exitCode !== null || child.signalCode !== null,
    /** Closes the window and waits for the end of the app. */
    async close() {
      askToClose();
      await waitForEnd();
    },
    /** Ends the process at once, like a crash. */
    async kill() {
      kill();
      await exited;
    },
  };
}
