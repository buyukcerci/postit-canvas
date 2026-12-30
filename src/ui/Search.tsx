import { useMemo, useState, type KeyboardEvent } from "react";
import { groupIdOf, rectOf } from "../board/cards";
import { groupName } from "../board/groups";
import { noteTitle, searchKey } from "../board/text";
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
  const photos = useApp((state) => state.board.photos);
  const [query, setQuery] = useState("");
  const view = useCanvasView();

  const found = useMemo(() => {
    const wanted = searchKey(query.trim());
    // A photo without a title has nothing to be found by, and many rows for such photos
    // would hide the notes.
    const titled = Object.values(photos).filter(({ title }) => title.trim());
    return [
      ...Object.values(notes).map((note) => ({ id: note.id, title: noteTitle(note) })),
      ...titled.map(({ id, title }) => ({ id, title: title.trim() })),
    ]
      .filter(({ title }) => searchKey(title).includes(wanted))
      .sort((a, b) => byName.compare(a.title, b.title));
  }, [notes, photos, query]);

  const choose = (id: string) => {
    reveal(id);
    view.showItem(rectOf(useApp.getState().board, id)!);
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
          if (event.key === "Enter" && found[0]) choose(found[0].id);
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
        {found.slice(0, MAX_ROWS).map(({ id, title }) => (
          <Row key={id} id={id} title={title} onChoose={() => choose(id)} />
        ))}
      </ul>
      {found.length > MAX_ROWS && (
        <p className="section-hint">
          and {found.length - MAX_ROWS} more. Type to find a certain note.
        </p>
      )}
    </section>
  );
}

function Row({ id, title, onChoose }: { id: string; title: string; onChoose: () => void }) {
  const isPhoto = useApp((state) => Boolean(state.board.photos[id]));
  const group = useApp((state) => state.board.groups[groupIdOf(state.board, id) ?? ""]);
  const place = group && `in ${groupName(group)}`;
  const detail = isPhoto ? (place ? `Photo ${place}` : "Photo") : place;
  return (
    <li>
      <button className="row row-button" onClick={onChoose}>
        <span className="row-text">
          <span className="row-title" title={title}>
            {title}
          </span>
          {detail && <small title={group && groupName(group)}>{detail}</small>}
        </span>
      </button>
    </li>
  );
}
