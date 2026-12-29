import type { Look } from "../look";
import { useApp } from "../state/store";
import { changeSettings } from "../storage/session";
import { chooseImport, exportNotes } from "../storage/transfer";

const ID = "settings";

export function openSettings(): void {
  useApp.setState({ transferResult: null });
  document.querySelector<HTMLDialogElement>(`#${ID}`)?.showModal();
}

export function closeSettings(): void {
  document.querySelector<HTMLDialogElement>(`#${ID}`)?.close();
}

export function SettingsDialog() {
  const settings = useApp((state) => state.settings);
  const hasTray = useApp((state) => state.hasTray);
  return (
    <dialog
      id={ID}
      aria-label="Settings"
      onClick={(event) => {
        // A click outside the content lands on the dialog itself.
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="question">
        <h2>Settings</h2>
        <label className="setting">
          Look
          <select
            className="button"
            value={settings.look ?? "system"}
            onChange={(event) => {
              const choice = event.target.value;
              void changeSettings({ look: choice === "system" ? null : (choice as Look) });
            }}
          >
            <option value="system">Same as the system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label className="setting">
          <input
            type="checkbox"
            checked={hasTray && settings.closeToTray}
            disabled={!hasTray}
            onChange={(event) => void changeSettings({ closeToTray: event.target.checked })}
          />
          Keep running in the system tray when I close the window
        </label>
        <p className="setting-hint">
          {hasTray
            ? "Otherwise the close button ends the app."
            : "There is no tray icon on this computer, so the close button ends the app."}
        </p>
        <ExportAndImport />
        <form method="dialog" className="answers">
          <button className="button">Close</button>
        </form>
      </div>
    </dialog>
  );
}

function ExportAndImport() {
  const busy = useApp((state) => state.isTransferring);
  const result = useApp((state) => state.transferResult);
  return (
    <section className="transfer" aria-label="Your notes">
      <h3>Your notes</h3>
      <div className="answers">
        <button className="button" disabled={busy} onClick={() => void exportNotes()}>
          Export
        </button>
        <button className="button" disabled={busy} onClick={() => void chooseImport(false)}>
          Import
        </button>
        <button className="button" disabled={busy} onClick={() => void chooseImport(true)}>
          Import an older copy
        </button>
      </div>
      <p className="transfer-hint">
        Export saves everything on the canvas in one zip file, as a safe copy or for another
        computer. Older copies are those that the app keeps by itself. If the name starts with
        “before-import”, the copy was made just before an import.
      </p>
      {/* Always there, because screen readers announce only changes inside a known region. */}
      <div role="status" aria-label="Export and import">
        {result && (
          <p className={result.failed ? "transfer-result is-failed" : "transfer-result"}>
            <strong>{result.text}</strong>
            {result.detail && <span className="detail">{result.detail}</span>}
          </p>
        )}
      </div>
    </section>
  );
}
