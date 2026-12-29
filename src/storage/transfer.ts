import { useApp, type TransferResult } from "../state/store";
import { toFile } from "./boardFile";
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
      const path = await backend.exportBoard(toFile(useApp.getState().board));
      return path === null ? null : { text: "Your notes are exported.", detail: path, failed: false };
    } catch (error) {
      return { text: "The export did not work.", detail: String(error), failed: true };
    }
  });
}
