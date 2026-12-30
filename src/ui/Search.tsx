import { useMemo, useState, type KeyboardEvent } from "react";
import { noteRect } from "../board/geometry";
import { groupName } from "../board/groups";
import { noteTitle, searchKey } from "../board/text";
import type { Note } from "../board/types";
import { useCanvasView } from "../canvas/useCanvasView";
import { reveal, useApp } from "../state/store";

const MAX_ROWS = 100;
// Much faster than localeCompare, and with "Note 2" before "Note 10".
const byName = new Intl.Collator(undefined, { numeric: true });

export function focusSearch(): void {
  const field = document.querySelector<HTMLInputElement>("#search");
  field?.focus();
  field?.select();
}

export function Search() {
  const notes = useApp((state) => state.board.notes);
  const groups = useApp((state) => state.board.groups);
  const [query, setQuery] = useState("");
  const view = useCanvasView();

  const found = useMemo(() => {
    const wanted = searchKey(query.trim());
    return Object.values(notes)
      .filter((note) => searchKey(noteTitle(note)).includes(wanted))
      .sort((a, b) => byName.compare(noteTitle(a), noteTitle(b)));
  }, [notes, query]);

  const choose = (note: Note) => {
    reveal(note.id);
    view.showItem(noteRect(note));
  };

  // Up and down walk through the field and the rows.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("input, .row-button")];
    const index = stops.indexOf(document.activeElement as HTMLElement);
    const next = stops[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <section className="section search" onKeyDown={onKeyDown}>
      <input
        id="search"
        type="search"
        className="search-field"
        placeholder="Search titles (Ctrl+F)"
        aria-label="Search titles"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && found[0]) choose(found[0]);
          if (event.key === "Escape") {
            setQuery("");
            event.currentTarget.blur();
          }
        }}
      />
      {found.length === 0 && query.trim() && (
        <p className="section-hint is-cut" title={query.trim()}>
          No title contains “{query.trim()}”.
        </p>
      )}
      <ul className="rows" aria-label="Found notes">
        {found.slice(0, MAX_ROWS).map((note) => {
          const group = note.groupId ? groups[note.groupId] : undefined;
          return (
            <li key={note.id}>
              <button className="row row-button" onClick={() => choose(note)}>
                <span className="row-text">
                  <span className="row-title" title={noteTitle(note)}>
                    {noteTitle(note)}
                  </span>
                  {group && <small title={groupName(group)}>in {groupName(group)}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {found.length > MAX_ROWS && (
        <p className="section-hint">
          and {found.length - MAX_ROWS} more. Type to find a certain note.
        </p>
      )}
    </section>
  );
}
