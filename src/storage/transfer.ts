import {
  addImported,
  countPhotos,
  picturesArrived,
  replaceBoard,
  useApp,
  type TransferResult,
} from "../state/store";
import type { ChosenImport } from "./backend";
import { fromImport, toFile } from "./boardFile";
import { backend } from "./session";

/** One at a time: while the user chooses a file, the page may still take clicks. */
async function transfer(work: () => Promise<TransferResult | null>): Promise<void> {
  if (useApp.getState().isTransferring) return;
  useApp.setState({ isTransferring: true, transferResult: null });
  const transferResult = await work();
  useApp.setState({ isTransferring: false, transferResult });
}

/** Everything is on the board at this point: an open field hands over its text when it loses the focus. */
export function exportNotes(): Promise<void> {
  return transfer(async () => {
    try {
      const { board } = useApp.getState();
      const exported = await backend.exportBoard(toFile(board));
      if (!exported) return null;
      const { path, missing } = exported;
      const lost = [
        ...Object.values(board.photos),
        ...Object.values(board.deletedPhotos).map((entry) => entry.photo),
      ].filter(({ file }) => missing.includes(file)).length;
      const text =
        lost === 0
          ? "Your notes are exported."
          : `Your notes are exported, but without ${countPhotos(lost)} whose picture file is missing or damaged.`;
      return { text, detail: path, failed: false };
    } catch (error) {
      return { text: "The export did not work.", detail: String(error), failed: true };
    }
  });
}

/** Lets the user choose a file. When there are notes in it, the next step is the question what to do with them. */
export function chooseImport(olderCopy: boolean): Promise<void> {
  return transfer(async () => {
    try {
      const chosen = await backend.chooseImport(olderCopy);
      if (!chosen) return null;
      if (chosen.status !== "ready") return explain(chosen);
      const { name, savedAt, missing } = chosen;
      const pendingImport = { name, savedAt, missing, board: fromImport(chosen.board) };
      useApp.setState({ pendingImport, importProblem: null });
      return null;
    } catch (error) {
      return { text: "Nothing was imported.", detail: String(error), failed: true };
    }
  });
}

function explain(file: Exclude<ChosenImport, { status: "ready" }>): TransferResult {
  const reasons = {
    newer: "It comes from a newer version of Postit Canvas. Install that version to import it.",
    damaged: "The file is damaged.",
    foreign: "This is not a file with notes from Postit Canvas.",
    tooLarge: "The file is far too large for notes.",
  };
  const reason = file.status === "unreadable" ? file.message : reasons[file.status];
  return { text: "Nothing was imported.", detail: `${file.name}: ${reason}`, failed: true };
}

export function cancelImport(): void {
  useApp.setState({ pendingImport: null, importProblem: null });
}

/**
 * Brings the notes and photos of the chosen file onto the canvas. Before that the present
 * notes are kept as a copy, and the picture files are stored; without both nothing changes.
 * Gives the ids of what has come in, or null when the import did not happen.
 */
export async function importNotes(how: "add" | "replace"): Promise<string[] | null> {
  const { pendingImport, isTransferring, board } = useApp.getState();
  if (!pendingImport || isTransferring) return null;
  useApp.setState({ isTransferring: true, importProblem: null });
  let missing: string[];
  let problem = "Nothing was imported, because no copy could be kept.";
  try {
    await backend.keepCopy(toFile(board));
    problem = "Nothing was imported, because the photos could not be stored.";
    missing = await backend.bringPhotos();
    picturesArrived();
  } catch (error) {
    useApp.setState({ importProblem: { text: problem, detail: String(error) } });
    return null;
  } finally {
    useApp.setState({ isTransferring: false });
  }
  // The user can still cancel while the copy is being written.
  if (useApp.getState().pendingImport !== pendingImport) return null;
  cancelImport();
  if (how === "add") return addImported(pendingImport.board, missing);
  replaceBoard(pendingImport.board, missing);
  return [...Object.keys(pendingImport.board.notes), ...Object.keys(pendingImport.board.photos)];
}
