import { useEffect, useRef } from "react";
import { visibleBox } from "../board/groups";
import { useCanvasView } from "../canvas/useCanvasView";
import { countItems, countPhotos, useApp } from "../state/store";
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

  const bringIn = async (how: "add" | "replace") => {
    const ids = await importNotes(how);
    const { board } = useApp.getState();
    const box = visibleBox(board, ids ?? []);
    if (box) view.showBox(box);
  };

  const count = (items: object) => Object.keys(items).length;
  const lost = Object.values(file?.board.photos ?? {}).filter((photo) => file!.missing.includes(photo.file));
  return (
    <dialog ref={dialog} aria-label="Import notes" onClose={cancelImport}>
      {file && (
        <div className="question">
          <h2>Import these notes?</h2>
          <p>
            <strong className="file-name">{file.name}</strong> has{" "}
            {countItems(count(file.board.notes), count(file.board.photos), " and ")}
            {file.savedAt !== null && <>, saved on {new Date(file.savedAt).toLocaleString()}</>}.
          </p>
          {lost.length > 0 && (
            <p>
              The picture files of {countPhotos(lost.length)} are not there. You will see empty
              frames in their places.
            </p>
          )}
          <p>
            <strong>Add</strong> keeps everything on the canvas and brings in what is missing. Notes
            and photos that are the same already are skipped.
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
              <strong>{problem.text}</strong> <span className="detail">{problem.detail}</span>
            </p>
          )}
          <div className="answers">
            <button
              className="button is-primary"
              autoFocus
              disabled={busy}
              onClick={() => void bringIn("add")}
            >
              Add
            </button>
            <button
              className="button is-danger"
              disabled={busy}
              onClick={() => void bringIn("replace")}
            >
              Replace
            </button>
            <button className="button" onClick={cancelImport}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
