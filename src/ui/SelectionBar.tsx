import type { ReactNode } from "react";
import { describeArrow } from "../canvas/edges";
import {
  connectNotes,
  deleteSelection,
  reverse,
  selectedArrowIds,
  selectedNoteIds,
  startEditing,
  toggleDirected,
  useApp,
} from "../state/store";

/** What can be done with the selection, shown only while something is selected. */
export function SelectionBar() {
  const board = useApp((state) => state.board);
  const selection = useApp((state) => state.selection);
  const isEditing = useApp((state) => state.editing !== null);
  if (isEditing) return null;

  const notes = selectedNoteIds({ board, selection });
  const arrows = selectedArrowIds({ board, selection });
  if (notes.length > 0) return <NoteActions ids={notes} />;
  if (arrows.length === 0) return null;

  const [id] = arrows;
  const arrow = arrows.length === 1 && board.arrows[id!];
  if (!arrow) return <Bar label={`${arrows.length} arrows`} />;
  return (
    <Bar label={describeArrow(board, arrow)}>
      <button className="button" title="Switch (D)" onClick={() => toggleDirected(arrow.id)}>
        {arrow.directed ? "Make undirected" : "Make directed"}
      </button>
      {arrow.directed && (
        <button className="button" title="Reverse (R)" onClick={() => reverse(arrow.id)}>
          Reverse
        </button>
      )}
    </Bar>
  );
}

function NoteActions({ ids }: { ids: string[] }) {
  const [first, second] = ids;
  return (
    <Bar label={ids.length === 1 ? "1 note" : `${ids.length} notes`}>
      {ids.length === 1 && (
        <button className="button" title="Write in this note (Enter)" onClick={() => startEditing(first!)}>
          Edit
        </button>
      )}
      {ids.length === 2 && (
        <button className="button" title="Draw an arrow (L)" onClick={() => connectNotes(first!, second!)}>
          Connect
        </button>
      )}
    </Bar>
  );
}

function Bar({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      <span className="selection-label" title={label}>
        {label}
      </span>
      {children}
      <button className="button is-danger" title="Delete (Del)" onClick={deleteSelection}>
        Delete
      </button>
    </div>
  );
}
