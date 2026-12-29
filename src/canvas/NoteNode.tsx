import { Handle, type NodeProps } from "@xyflow/react";
import { memo, useState } from "react";
import { NoteEditor } from "./NoteEditor";
import { sides, type NoteNodeType } from "./nodes";

export const NoteNode = memo(function NoteNode({ data, selected }: NodeProps<NoteNodeType>) {
  const { note, editing } = data;
  const [hovered, setHovered] = useState(false);
  if (editing) return <NoteEditor note={note} field={editing} />;
  return (
    <div
      className="note-place"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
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
      {/* Only where the mouse is: four of them on every note would slow down a full canvas. */}
      {hovered &&
        sides.map(({ id, position }) => (
          <Handle key={id} id={id} type="source" position={position} title="Drag to another note to connect" />
        ))}
    </div>
  );
});
