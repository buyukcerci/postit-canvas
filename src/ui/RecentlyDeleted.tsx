import { useState } from "react";
import { DAYS_IN_RECENTLY_DELETED, daysLeft, photosWith } from "../board/board";
import { rectOf } from "../board/cards";
import { photoTitle } from "../board/photos";
import { noteTitle } from "../board/text";
import { PhotoPicture } from "../canvas/PhotoPicture";
import { useCanvasView } from "../canvas/useCanvasView";
import { countPhotos, restore, useApp } from "../state/store";

export function RecentlyDeleted() {
  const board = useApp((state) => state.board);
  const [isOpen, setIsOpen] = useState(false);
  const view = useCanvasView();
  const now = Date.now();
  const notes = Object.values(board.deleted).map(({ note, deletedAt }) => {
    const photos = photosWith(board, note.id).length;
    const [title, more] = [noteTitle(note), photos > 0 ? `with ${countPhotos(photos)}` : ""];
    return { id: note.id, file: null, title, more, text: note.body, deletedAt };
  });
  // The photos on a deleted note come back with it, so they have no row of their own.
  const photos = Object.values(board.deletedPhotos)
    .filter(({ photo, withNote }) => !(withNote && photo.noteId && board.deleted[photo.noteId]))
    .map(({ photo: { id, file, title }, deletedAt }) => {
      return { id, file, title: photoTitle({ title }), more: "photo", text: "", deletedAt };
    });
  const entries = [...notes, ...photos].sort((a, b) => b.deletedAt - a.deletedAt);

  return (
    <details
      className="section recently-deleted"
      onToggle={(event) => setIsOpen(event.currentTarget.open)}
    >
      <summary>
        Recently deleted <span className="count">{entries.length}</span>
      </summary>
      <p className="section-hint">
        Deleted notes and photos stay here for {DAYS_IN_RECENTLY_DELETED} days.
      </p>
      <ul className="rows">
        {entries.map(({ id, file, title, more, text, deletedAt }) => {
          const days = daysLeft(deletedAt, now);
          return (
            <li key={id} className="row">
              {file && isOpen && (
                <span className="row-photo">
                  <PhotoPicture file={file} />
                </span>
              )}
              <span className="row-text" title={`${title}\n\n${text}`.trim()}>
                {title}
                <small>
                  {days === 1 ? "last day" : `${days} days left`}
                  {more && `, ${more}`}
                </small>
              </span>
              <button
                className="button is-small"
                aria-label={`Restore ${title}`}
                onClick={() => {
                  restore(id);
                  view.showItem(rectOf(useApp.getState().board, id)!);
                }}
              >
                Restore
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
