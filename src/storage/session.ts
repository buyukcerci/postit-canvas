import { expireDeleted, useApp } from "../state/store";
import { emptyBoard } from "../board/types";
import { createAutosave, type Autosave } from "./autosave";
import { tauriBackend, type Backend } from "./backend";
import { fromFile, toFile } from "./boardFile";

/** Closing waits this long for a save before the user is asked what to do. */
const CLOSE_PATIENCE_MS = 5000;

let backend: Backend = tauriBackend;
let autosave: Autosave | null = null;
let expiry: ReturnType<typeof setInterval> | undefined;
let stopWatching = () => {};

/** Opens the notes file and keeps it up to date from then on. */
export async function openBoard(use: Backend = tauriBackend): Promise<void> {
  backend = use;
  await backend.onClose(mayClose);
  await load();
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

export function saveNow(): Promise<boolean> {
  return autosave?.flush() ?? Promise.resolve(true);
}

async function mayClose(): Promise<boolean> {
  // Lets a field hand over what was typed in it, such as an unfinished tag.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const patience = new Promise<boolean>((done) => setTimeout(done, CLOSE_PATIENCE_MS, false));
  const saved = await Promise.race([saveNow(), patience]);
  if (!saved) useApp.setState({ askBeforeClosing: true });
  return saved;
}

export function closeWithoutSaving(): Promise<void> {
  return backend.closeNow();
}
