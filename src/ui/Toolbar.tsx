import { useCanvasView } from "../canvas/useCanvasView";
import { addNote, redo, undo, useApp } from "../state/store";
import { useLook } from "../look";
import { changeSettings } from "../storage/session";
import { openHelp } from "./Help";
import { openSettings } from "./SettingsDialog";

export function Toolbar() {
  const view = useCanvasView();
  return (
    <header className="toolbar" aria-label="Tools" role="toolbar">
      <button
        className="button is-primary"
        title="New note (N)"
        onClick={() => addNote(view.center(), { avoidOthers: true })}
      >
        + New note
      </button>
      <TravelButton name="Undo" keys="Ctrl+Z" step="past" onClick={undo} />
      <TravelButton name="Redo" keys="Ctrl+Y" step="future" onClick={redo} />
      <span className="spacer" />
      <SaveState />
      <button className="button" title="Show everything (Ctrl+0)" onClick={view.showAll}>
        Show all
      </button>
      <LookSwitch />
      <button className="button" title="Settings" onClick={openSettings}>
        Settings
      </button>
      <button className="button" title="Shortcuts (?)" aria-label="Shortcuts" onClick={openHelp}>
        ?
      </button>
    </header>
  );
}

function TravelButton(props: {
  name: string;
  keys: string;
  step: "past" | "future";
  onClick: () => void;
}) {
  const action = useApp((state) => state[props.step].at(-1)?.action);
  return (
    <button
      className="button"
      disabled={!action}
      title={action ? `${props.name}: ${action} (${props.keys})` : `Nothing to ${props.name.toLowerCase()}`}
      onClick={props.onClick}
    >
      {props.name}
    </button>
  );
}

function LookSwitch() {
  const look = useLook();
  return (
    <button
      className="button switch"
      role="switch"
      aria-checked={look === "dark"}
      title="Switch between the light and the dark look"
      onClick={() => void changeSettings({ look: look === "dark" ? "light" : "dark" })}
    >
      <span className="switch-label">Dark mode</span>
      <span className="switch-track">
        <span className="switch-knob" />
      </span>
    </button>
  );
}

function SaveState() {
  const status = useApp((state) => state.saveStatus);
  const text = { saved: "Saved", saving: "Saving…", failed: "Not saved" }[status.kind];
  return (
    <span className={`save-state is-${status.kind}`} role="status">
      {text}
    </span>
  );
}
