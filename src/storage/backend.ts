import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Look } from "../look";
import type { BoardFile } from "./boardFile";

export type Notice =
  | { kind: "restored"; copyFrom: number; damagedFile: string | null }
  | { kind: "startedEmpty"; damagedFile: string };

export type Loaded =
  | { status: "ready"; board: BoardFile | null; notice: Notice | null }
  | { status: "newer"; path: string }
  | { status: "unreadable"; path: string; message: string };

export interface Saved {
  backupProblem: string | null;
}

/** The part of the app outside the page. Tests put a stand-in here. */
export interface Backend {
  load(): Promise<Loaded>;
  /** Rejects with a message when the board could not be saved. */
  save(board: BoardFile): Promise<Saved>;
  /** Shows and remembers the look. Rejects with a message when it could not be stored. */
  setLook(look: Look): Promise<void>;
  /** Asks `mayClose` whenever the user closes the window. */
  onClose(mayClose: () => Promise<boolean>): Promise<unknown>;
  closeNow(): Promise<void>;
}

export const tauriBackend: Backend = {
  load: () => invoke("load_board"),
  save: (board) => invoke("save_board", { board }),
  setLook: (look) => invoke("set_look", { look }),
  onClose: (mayClose) =>
    getCurrentWindow().onCloseRequested(async (event) => {
      if (!(await mayClose())) event.preventDefault();
    }),
  closeNow: () => getCurrentWindow().destroy(),
};
