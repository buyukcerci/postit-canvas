import { Handle, Position, type NodeProps } from "@xyflow/react";
import { memo, useEffect, useState } from "react";
import { NoteEditor } from "./NoteEditor";
import { NoteText } from "./NoteText";
import { Anchor } from "./Anchor";
import { CENTER, type NoteNodeType } from "./nodes";

const sides = [Position.Top, Position.Right, Position.Bottom, Position.Left];

export const NoteNode = memo(function NoteNode({ data, selected }: NodeProps<NoteNodeType>) {
  const { note, editing } = data;
  const [hovered, setHovered] = useState(false);
  // The editor replaces the element, and then the browser never says that the mouse has left it.
  useEffect(() => setHovered(false), [editing]);
  if (editing) {
    return (
      <>
        <Anchor />
        <NoteEditor note={note} field={editing} />
      </>
    );
  }
  return (
    <div
      className="note-place"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <Anchor />
      <article className="note">
        <h3 className={note.title.trim() ? "note-title" : "note-title is-empty"}>
          {note.title.trim() || "Untitled"}
        </h3>
        {/* The wheel scrolls the text of a selected note and zooms the canvas otherwise. */}
        <div className={selected ? "note-body nowheel" : "note-body"}>
          <NoteText id={note.id} body={note.body} />
        </div>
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
        sides.map((side) => (
          <Handle
            key={side}
            id={CENTER}
            type="source"
            position={side}
            title="Drag to another note to connect"
          />
        ))}
    </div>
  );
});
