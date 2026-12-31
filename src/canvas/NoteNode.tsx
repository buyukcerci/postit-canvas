import type { NodeProps } from "@xyflow/react";
import { memo, useCallback, useEffect, useState } from "react";
import { NoteEditor } from "./NoteEditor";
import { LongText } from "./LongText";
import { NoteText } from "./NoteText";
import { Anchor } from "./Anchor";
import { CoveredArrows } from "./CoveredArrows";
import { Dots } from "./Dots";
import { keepScroll } from "./keepScroll";
import type { NoteNodeType } from "./nodes";
import { MAX_FORMATTED } from "../board/markup";

export const NoteNode = memo(function NoteNode(props: NodeProps<NoteNodeType>) {
  const { data, selected } = props;
  const { note, editing, isTarget } = data;
  const { id } = note;
  const body = useCallback((element: HTMLElement | null) => (element ? keepScroll(id, element) : undefined), [id]);
  const [hovered, setHovered] = useState(false);
  // The editor replaces the element, and then the browser never says that the mouse has left it.
  useEffect(() => setHovered(false), [editing]);
  if (editing) {
    // Nothing is drawn over the text while it is written.
    return (
      <>
        <Anchor />
        <NoteEditor note={note} field={editing} />
      </>
    );
  }
  const isLong = note.body.length > MAX_FORMATTED;
  return (
    <div
      className="note-place"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <Anchor />
      <article className={isTarget ? "note is-target" : "note"}>
        <h3 className={note.title.trim() ? "note-title" : "note-title is-empty"}>
          {note.title.trim() || "Untitled"}
        </h3>
        {/* The wheel scrolls the text of a selected note and zooms the canvas otherwise. */}
        <LongText id={id} isLong={isLong} canTab={selected}>
          <div ref={body} className={selected ? "note-body nowheel" : "note-body"}>
            {isLong ? note.body : <NoteText id={id} body={note.body} />}
          </div>
        </LongText>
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
      <CoveredArrows {...props} />
      {hovered && <Dots />}
    </div>
  );
});
