import { DAYS_IN_RECENTLY_DELETED, daysLeft } from "../board/board";
import { noteTitle } from "../board/text";
import { useCanvasView } from "../canvas/useCanvasView";
import { restore, useApp } from "../state/store";

export function RecentlyDeleted() {
  const deleted = useApp((state) => state.board.deleted);
  const view = useCanvasView();
  const now = Date.now();
  const entries = Object.values(deleted).sort((a, b) => b.deletedAt - a.deletedAt);

  return (
    <details className="section recently-deleted">
      <summary>
        Recently deleted <span className="count">{entries.length}</span>
      </summary>
      <p className="section-hint">
        Deleted notes stay here for {DAYS_IN_RECENTLY_DELETED} days.
      </p>
      <ul className="rows">
        {entries.map(({ note, deletedAt }) => {
          const days = daysLeft(deletedAt, now);
          return (
            <li key={note.id} className="row">
              <span className="row-text" title={`${noteTitle(note)}\n\n${note.body}`.trim()}>
                {noteTitle(note)}
                <small>{days === 1 ? "last day" : `${days} days left`}</small>
              </span>
              <button
                className="button is-small"
                aria-label={`Restore ${noteTitle(note)}`}
                onClick={() => {
                  restore(note.id);
                  view.showNote(note);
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
