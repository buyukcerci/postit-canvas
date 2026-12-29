import type { NodeProps } from "@xyflow/react";
import { memo } from "react";
import { NoteEditor } from "./NoteEditor";
import type { NoteNodeType } from "./nodes";

export const NoteNode = memo(function NoteNode({ data, selected }: NodeProps<NoteNodeType>) {
  const { note, editing } = data;
  if (editing) return <NoteEditor note={note} field={editing} />;
  return (
    <article className="note">
      <h3 className={note.title.trim() ? "note-title" : "note-title is-empty"}>
        {note.title.trim() || "Untitled"}
      </h3>
      {/* The wheel scrolls the text of a selected note and zooms the canvas otherwise. */}
      <div className={selected ? "note-body nowheel" : "note-body"}>{note.body}</div>
      {note.tags.length > 0 && (
        <ul className="note-tags">
          {note.tags.map((tag) => (
            <li key={tag} className="tag">
              {tag}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
});
