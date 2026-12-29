import { deleteSelection, selectedNoteIds, startEditing, useApp } from "../state/store";

/** What can be done with the selection, shown only while something is selected. */
export function SelectionBar() {
  const state = useApp();
  const notes = selectedNoteIds(state);
  const [first] = notes;
  if (!first || state.editing) return null;

  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      <span className="selection-label">
        {notes.length === 1 ? "1 note" : `${notes.length} notes`}
      </span>
      {notes.length === 1 && (
        <button className="button" title="Write in this note (Enter)" onClick={() => startEditing(first)}>
          Edit
        </button>
      )}
      <button className="button is-danger" title="Delete (Del)" onClick={deleteSelection}>
        Delete
      </button>
    </div>
  );
}
