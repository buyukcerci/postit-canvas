import { useEffect, useRef } from "react";
import { visibleBox } from "../board/groups";
import { useCanvasView } from "../canvas/useCanvasView";
import { countNotes, useApp } from "../state/store";
import { cancelImport, importNotes } from "../storage/transfer";
import { closeSettings } from "./SettingsDialog";

/** Shown after a file was chosen, before anything changes. */
export function ImportQuestion() {
  const file = useApp((state) => state.pendingImport);
  const problem = useApp((state) => state.importProblem);
  const busy = useApp((state) => state.isTransferring);
  const view = useCanvasView();
  const dialog = useRef<HTMLDialogElement>(null);
  const open = file !== null;

  useEffect(() => {
    if (open) {
      closeSettings();
      dialog.current?.showModal();
    } else {
      dialog.current?.close();
    }
  }, [open]);

  const replace = async () => {
    if (!(await importNotes())) return;
    const { board } = useApp.getState();
    const box = visibleBox(board, Object.values(board.notes));
    if (box) view.showBox(box);
  };

  return (
    <dialog ref={dialog} aria-label="Import notes" onClose={cancelImport}>
      {file && (
        <div className="question">
          <h2>Import these notes?</h2>
          <p>
            <strong className="file-name">{file.name}</strong> has{" "}
            {countNotes(Object.keys(file.board.notes).length)}
            {file.savedAt !== null && <>, saved on {new Date(file.savedAt).toLocaleString()}</>}.
          </p>
          <p>
            <strong>Replace</strong> puts them in the place of everything that you have now, also in
            Recently deleted.
          </p>
          <p>
            The app keeps a copy of your notes first, for 30 days, and you can undo the import.
          </p>
          {problem && (
            <p role="alert">
              <strong>Nothing was imported, because no copy could be kept.</strong>{" "}
              <span className="detail">{problem}</span>
            </p>
          )}
          <div className="answers">
            <button className="button is-danger" disabled={busy} onClick={() => void replace()}>
              Replace
            </button>
            <button className="button" autoFocus onClick={cancelImport}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
