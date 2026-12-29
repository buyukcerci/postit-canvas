import { useCanvasView } from "../canvas/useCanvasView";
import { addNote, redo, undo, useApp } from "../state/store";
import { openHelp } from "./Help";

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

function SaveState() {
  const status = useApp((state) => state.saveStatus);
  const text = { saved: "Saved", saving: "Saving…", failed: "Not saved" }[status.kind];
  return (
    <span className={`save-state is-${status.kind}`} role="status">
      {text}
    </span>
  );
}
