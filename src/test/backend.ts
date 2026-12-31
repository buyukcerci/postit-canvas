import type { AddedPhoto, Backend, ChosenImport, Loaded, Settings } from "../storage/backend";
import type { BoardFile } from "../storage/boardFile";

/** Everything that needs no waiting has happened after this. */
const settle = () => new Promise((done) => setTimeout(done));

/** A notes file in memory that can be told to fail. */
export function fakeBackend(loaded: Loaded = { status: "ready", board: null, notice: null }) {
  let close = () => {};
  let quit = () => {};
  const fake = {
    loaded,
    file: null as BoardFile | null,
    saves: 0,
    problem: null as string | null,
    /** The exported file, and where the user wants it. Null when the user cancels. */
    exported: null as BoardFile | null,
    exportPath: "C:\\backup\\notes.zip" as string | null,
    /** The app has ended. */
    closed: false,
    hidden: false,
    hasTray: false,
    settings: { look: null, closeToTray: true, trayExplained: false } as Settings,
    /** The file that the user picks for an import, and whether the older copies were offered. */
    chosen: null as ChosenImport | null,
    startedAtCopies: null as boolean | null,
    copies: [] as BoardFile[],
    copyProblem: null as string | null,
    /** What the app finds out about a picture file, by its name. Others are pictures. */
    pictures: {} as Record<string, AddedPhoto>,
    /** The names of photos that are not in the chosen file, and why none could be stored. */
    missing: [] as string[],
    photoProblem: null as string | null,
    async load() {
      return fake.loaded;
    },
    async save(board: BoardFile) {
      if (fake.problem) throw fake.problem;
      fake.saves++;
      fake.file = structuredClone(board);
      return { backupProblem: null };
    },
    async loadSettings() {
      return { settings: fake.settings, hasTray: fake.hasTray };
    },
    async changeSettings(change: Partial<Settings>) {
      if (fake.problem) throw fake.problem;
      fake.settings = { ...fake.settings, ...change };
    },
    async onClose(handle: () => void) {
      close = handle;
    },
    async onQuit(handle: () => void) {
      quit = handle;
    },
    async hideToTray() {
      fake.hidden = true;
    },
    async show() {
      fake.hidden = false;
    },
    async endApp() {
      fake.closed = true;
    },
    async exportBoard(board: BoardFile) {
      if (fake.problem) throw fake.problem;
      if (!fake.exportPath) return null;
      fake.exported = structuredClone(board);
      return { path: fake.exportPath, missing: fake.missing };
    },
    async addPhoto(file: Blob): Promise<AddedPhoto> {
      if (fake.photoProblem) throw fake.photoProblem;
      const { name } = file as File;
      const known = fake.pictures[name];
      return known ?? { status: "ready", file: name, pixelWidth: 400, pixelHeight: 300 };
    },
    photoUrl: (file: string, size: string) => `photo:${size}/${file}`,
    async makePreview() {
      return null as string | null;
    },
    async bringPhotos() {
      if (fake.photoProblem) throw fake.photoProblem;
      return fake.missing;
    },
    async chooseImport(olderCopy: boolean) {
      if (fake.problem) throw fake.problem;
      fake.startedAtCopies = olderCopy;
      return fake.chosen;
    },
    async keepCopy(board: BoardFile) {
      if (fake.copyProblem) throw fake.copyProblem;
      fake.copies.push(structuredClone(board));
    },
    /** What the X of the window does. */
    async clickClose() {
      close();
      await settle();
    },
    /** "Quit" in the menu of the tray icon. */
    async clickQuit() {
      quit();
      await settle();
    },
  };
  return fake satisfies Backend;
}
