import { expireDeleted, useApp, type Leaving } from "../state/store";
import { emptyBoard } from "../board/types";
import { showLook } from "../look";
import { createAutosave, type Autosave } from "./autosave";
import { tauriBackend, type Backend, type Settings } from "./backend";
import { fromFile, toFile } from "./boardFile";

/** Closing waits this long for a save before the user is asked what to do. */
const CLOSE_PATIENCE_MS = 5000;

export let backend: Backend = tauriBackend;
let autosave: Autosave | null = null;
let expiry: ReturnType<typeof setInterval> | undefined;
let stopWatching = () => {};

/** Opens the notes file and keeps it up to date from then on. */
export async function openBoard(use: Backend = tauriBackend): Promise<void> {
  backend = use;
  await backend.onClose(() => void leave("close"));
  await backend.onQuit(() => void leave("quit"));
  // Whoever shuts down the computer leaves the window first.
  window.addEventListener("blur", saveOnBlur);
  await Promise.all([loadSettings(), load()]);
}

/** Tries again after the file could not be read. */
export async function load(): Promise<void> {
  stopWatching();
  autosave?.stop();
  autosave = null;
  const loaded = await backend
    .load()
    .catch((error) => ({ status: "unreadable" as const, path: "", message: String(error) }));

  if (loaded.status !== "ready") {
    useApp.setState({ phase: loaded });
    return;
  }

  const board = loaded.board ? fromFile(loaded.board) : emptyBoard;
  useApp.setState({ board, past: [], future: [], phase: { status: "ready" }, notice: loaded.notice });

  const saver = createAutosave({
    read: () => useApp.getState().board,
    write: (content) => backend.save(toFile(content)),
    onStatus: (saveStatus) => useApp.setState({ saveStatus }),
  });
  autosave = saver;
  stopWatching = useApp.subscribe((state, before) => {
    if (state.board !== before.board) saver.changed();
  });

  expireDeleted();
  clearInterval(expiry);
  expiry = setInterval(expireDeleted, 60 * 60 * 1000);

  if (loaded.notice?.kind === "restored") {
    // The restored notes are so far only in the old copy. A new object counts as a change.
    useApp.setState((state) => ({ board: { ...state.board } }));
  }
}

const saveOnBlur = () => void saveNow();

export function saveNow(): Promise<boolean> {
  return autosave?.flush() ?? Promise.resolve(true);
}

/** The close button hides the window or ends the app, whatever is set. Quitting always ends it. */
export async function leave(how: Leaving): Promise<void> {
  // Lets a field hand over what was typed in it, such as an unfinished tag. It gets the
  // focus back at once, so that a user who returns to the window can go on writing.
  const field = document.activeElement;
  if (field instanceof HTMLElement) {
    field.blur();
    field.focus({ preventScroll: true });
  }
  const patience = new Promise<boolean>((done) => setTimeout(done, CLOSE_PATIENCE_MS, false));
  if (!(await Promise.race([saveNow(), patience]))) {
    useApp.setState({ askBeforeClosing: how });
    await backend.show();
    return;
  }

  const { settings, hasTray, phase } = useApp.getState();
  useApp.setState({ askBeforeClosing: null });
  if (how === "quit" || !settings.closeToTray || !hasTray || phase.status !== "ready") {
    return endApp();
  }
  if (!settings.trayExplained) {
    useApp.setState({ explainTray: true });
    return;
  }
  await hideToTray();
}

/** The user has read that the app stays in the tray. */
export async function acceptTray(): Promise<void> {
  void changeSettings({ trayExplained: true });
  await hideToTray();
}

async function hideToTray(): Promise<void> {
  useApp.setState({ explainTray: false });
  // A window that cannot be hidden must still react to its close button.
  await backend.hideToTray().catch(endApp);
}

/** Ends the app without looking at the notes again. */
export async function endApp(): Promise<void> {
  await settingsStored;
  await backend.endApp();
}

/** One after the other, so that the last choice is the one that stays. */
let settingsStored: Promise<void> = Promise.resolve();

/** Applies a choice at once. That it could not be stored is no reason to keep the old one. */
export function changeSettings(change: Partial<Settings>): Promise<void> {
  const settings = { ...useApp.getState().settings, ...change };
  useApp.setState({ settings });
  showLook(settings.look);
  settingsStored = settingsStored
    .then(() => backend.saveSettings(settings))
    .catch((error) => {
      const text = `This setting could not be remembered for the next start. ${String(error)}`;
      useApp.setState({ toast: { text, canUndo: false } });
    });
  return settingsStored;
}

async function loadSettings(): Promise<void> {
  try {
    const loaded = await backend.loadSettings();
    useApp.setState(loaded);
    showLook(loaded.settings.look);
  } catch {
    // The defaults do, and the notes must open in any case.
  }
}
