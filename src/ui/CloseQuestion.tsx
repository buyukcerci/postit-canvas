import { useEffect, useRef } from "react";
import { useApp } from "../state/store";
import { endApp, leave } from "../storage/session";

/** Shown when the window should close while the last changes cannot be saved. */
export function CloseQuestion() {
  const wanted = useApp((state) => state.askBeforeClosing);
  const open = wanted !== null;
  const status = useApp((state) => state.saveStatus);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  const stay = () => useApp.setState({ askBeforeClosing: null });
  return (
    <dialog ref={dialog} aria-label="Changes are not saved" onClose={stay}>
      <div className="question">
        <h2>Your last changes are not saved</h2>
        <p>If you close now, they are lost.</p>
        {status.kind === "failed" && <p className="detail">{status.message}</p>}
        <div className="answers">
          <button
            className="button is-primary"
            autoFocus
            onClick={() => wanted && void leave(wanted)}
          >
            Save and close
          </button>
          <button className="button" onClick={stay}>
            Keep open
          </button>
          <button className="button is-danger" onClick={() => void endApp()}>
            Close without saving
          </button>
        </div>
      </div>
    </dialog>
  );
}
