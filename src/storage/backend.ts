import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Look } from "../look";
import type { Picture } from "../board/photos";
import type { BoardFile } from "./boardFile";
import { keepPicture, makePreview, pictureUrl, type PreviewSize } from "./pictures";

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

/** A file that the user has chosen for an import, with what is in it. */
export type ChosenImport = { name: string } & (
  | {
      status: "ready";
      board: BoardFile;
      savedAt: number | null;
      /** The names of the photos that are neither in the file nor here. */
      missing: string[];
    }
  | { status: "newer" | "damaged" | "foreign" | "tooLarge" }
  | { status: "unreadable"; message: string }
);

/** A picture that is kept from now on, or why it is not. */
export type AddedPhoto =
  | ({ status: "ready" } & Picture)
  | { status: "foreign" | "damaged" | "tooLarge" };

export interface Exported {
  path: string;
  /** The names of the photos that are not in it, because their files are missing or damaged. */
  missing: string[];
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
  /** The others stay as they are stored. Rejects with a message when it could not be stored. */
  changeSettings(change: Partial<Settings>): Promise<void>;
  /** The user clicked the close button. The window stays until the page decides. */
  onClose(handle: () => void): Promise<unknown>;
  /** The user wants to end the app from the tray, maybe while the window is hidden. */
  onQuit(handle: () => void): Promise<unknown>;
  hideToTray(): Promise<void>;
  /** Brings the window back. After a request to quit it also says that the user decides now. */
  show(): Promise<void>;
  endApp(): Promise<void>;
  /** Keeps a picture file as it is. Rejects with a message when it could not be written. */
  addPhoto(file: Blob): Promise<AddedPhoto>;
  /** The address of a photo for an image in the page. */
  photoUrl(file: string, size: PreviewSize | "full"): string;
  /**
   * Makes a small version that is not there yet and gives its address, or null when the
   * photo is missing or damaged, or when nobody wants it any more.
   */
  makePreview(file: string, size: PreviewSize, isWanted: () => boolean): Promise<string | null>;
  /**
   * Asks for a place and writes the board with its photos there, in a zip file. Gives null
   * when the user has cancelled. Rejects with a message when it could not be written.
   */
  exportBoard(board: BoardFile): Promise<Exported | null>;
  /**
   * Asks for a file and reads it, or gives null when the user has cancelled. With `olderCopy`
   * the user starts at the copies that the app has made. Rejects when there are none.
   */
  chooseImport(olderCopy: boolean): Promise<ChosenImport | null>;
  /**
   * Brings the photos of the chosen file here. Gives the names of those that are neither
   * there nor here. Rejects with a message when they could not be written.
   */
  bringPhotos(): Promise<string[]>;
  /** Keeps a copy of the board next to the older ones. Rejects with a message when that fails. */
  keepCopy(board: BoardFile): Promise<void>;
}

export const tauriBackend: Backend = {
  load: () => invoke("load_board"),
  save: (board) => invoke("save_board", { board }),
  loadSettings: () => invoke("load_settings"),
  changeSettings: (change) => invoke("change_settings", { change }),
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
  addPhoto: keepPicture,
  photoUrl: pictureUrl,
  makePreview,
  exportBoard: (board) =>
    invoke("export_board", { board, utcOffsetMinutes: -new Date().getTimezoneOffset() }),
  chooseImport: (olderCopy) => invoke("choose_import", { olderCopy }),
  bringPhotos: () => invoke("bring_photos"),
  keepCopy: (board) => invoke("keep_copy", { board }),
};
