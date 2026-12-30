import { useEffect, useRef } from "react";
import { useApp } from "../state/store";
import { leave } from "../storage/session";

/** Shown when the app should end while photos are being added, until they are on the canvas. */
export function LeavingAfterPhotos() {
  const leaving = useApp((state) => state.leavingAfterPhotos);
  const open = leaving !== null;
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  const stay = () => useApp.setState({ leavingAfterPhotos: null });
  const close = () => {
    stay();
    if (leaving) void leave(leaving.how, { withoutPhotos: true });
  };
  return (
    <dialog ref={dialog} aria-label="Photos are being added" onClose={() => dialog.current?.open || stay()}>
      {leaving?.problems ? (
        <div className="question">
          <h2>Not every photo was added</h2>
          {leaving.problems.map((problem) => (
            <p key={problem} className="detail">
              {problem}
            </p>
          ))}
          <div className="answers">
            <button className="button is-primary" autoFocus onClick={stay}>
              Keep open
            </button>
            <button className="button" onClick={close}>
              Close
            </button>
          </div>
        </div>
      ) : (
        <div className="question">
          <h2>Photos are still being added</h2>
          <p>The app closes by itself as soon as they are on the canvas.</p>
          <div className="answers">
            <button className="button is-primary" autoFocus onClick={stay}>
              Keep open
            </button>
            <button className="button is-danger" onClick={close}>
              Close without them
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
