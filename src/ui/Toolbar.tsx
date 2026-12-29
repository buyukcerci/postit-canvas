import { useCanvasView } from "../canvas/useCanvasView";
import { addNote, useApp } from "../state/store";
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

function SaveState() {
  const status = useApp((state) => state.saveStatus);
  const text = { saved: "Saved", saving: "Saving…", failed: "Not saved" }[status.kind];
  return (
    <span className={`save-state is-${status.kind}`} role="status">
      {text}
    </span>
  );
}
