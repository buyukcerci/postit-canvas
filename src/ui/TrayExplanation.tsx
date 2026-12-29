import { useEffect, useRef } from "react";
import { useApp } from "../state/store";
import { acceptTray, leave } from "../storage/session";

/** Shown once, before the window goes to the tray for the first time. */
export function TrayExplanation() {
  const open = useApp((state) => state.explainTray);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (open) dialog.current?.showModal();
    else dialog.current?.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      aria-label="The app keeps running"
      onClose={() => useApp.setState({ explainTray: false })}
    >
      <div className="question">
        <h2>Postit Canvas keeps running</h2>
        <p>
          The window closes, but the app stays in the system tray. Its icon may be behind the small
          arrow there. Click the icon to open your notes again.
        </p>
        <p>
          To end the app, right-click the icon and choose <strong>Quit</strong>. In the settings you
          can make the close button do that.
        </p>
        <div className="answers">
          <button className="button is-primary" autoFocus onClick={() => void acceptTray()}>
            Got it
          </button>
          <button className="button" onClick={() => void leave("quit")}>
            Quit now
          </button>
        </div>
      </div>
    </dialog>
  );
}
