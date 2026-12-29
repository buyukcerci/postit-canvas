import type { Look } from "../look";
import { useApp } from "../state/store";
import { changeSettings } from "../storage/session";

const ID = "settings";

export function openSettings(): void {
  document.querySelector<HTMLDialogElement>(`#${ID}`)?.showModal();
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
        <form method="dialog" className="answers">
          <button className="button">Close</button>
        </form>
      </div>
    </dialog>
  );
}
