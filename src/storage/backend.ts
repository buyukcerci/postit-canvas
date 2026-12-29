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

export interface Settings {
  /** Without a choice the app follows the system. */
  look: Look | null;
  /** The close button hides the window and the app stays in the tray. */
  closeToTray: boolean;
  /** The user has been told that the app stays in the tray. */
  trayExplained: boolean;
}

/** The part of the app outside the page. Tests put a stand-in here. */
export interface Backend {
  load(): Promise<Loaded>;
  /** Rejects with a message when the board could not be saved. */
  save(board: BoardFile): Promise<Saved>;
  loadSettings(): Promise<{ settings: Settings; hasTray: boolean }>;
  /** Rejects with a message when they could not be stored. */
  saveSettings(settings: Settings): Promise<void>;
  /** The user clicked the close button. The window stays until the page decides. */
  onClose(handle: () => void): Promise<unknown>;
  /** The user wants to end the app from the tray, maybe while the window is hidden. */
  onQuit(handle: () => void): Promise<unknown>;
  hideToTray(): Promise<void>;
  /** Brings the window back. After a request to quit it also says that the user decides now. */
  show(): Promise<void>;
  endApp(): Promise<void>;
  /**
   * Asks for a place and writes the board there, in a zip file. Gives the path, or null
   * when the user has cancelled. Rejects with a message when it could not be written.
   */
  exportBoard(board: BoardFile): Promise<string | null>;
}

export const tauriBackend: Backend = {
  load: () => invoke("load_board"),
  save: (board) => invoke("save_board", { board }),
  loadSettings: () => invoke("load_settings"),
  saveSettings: (settings) => invoke("save_settings", { settings }),
  onClose: (handle) =>
    getCurrentWindow().onCloseRequested((event) => {
      event.preventDefault();
      handle();
    }),
  onQuit: (handle) => getCurrentWindow().listen("quit", handle),
  hideToTray: () => invoke("hide_to_tray"),
  show: () => invoke("show_page"),
  // The app ends with its only window.
  endApp: () => getCurrentWindow().destroy(),
  exportBoard: (board) =>
    invoke("export_board", { board, utcOffsetMinutes: -new Date().getTimezoneOffset() }),
};
