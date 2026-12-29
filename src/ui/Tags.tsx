import { useMemo } from "react";
import { groupFrames } from "../board/groups";
import { tagKey } from "../board/text";
import { useCanvasView } from "../canvas/useCanvasView";
import { groupTag, useApp } from "../state/store";

export function Tags() {
  const notes = useApp((state) => state.board.notes);
  const view = useCanvasView();

  const tags = useMemo(() => {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const tag of Object.values(notes).flatMap((note) => note.tags)) {
      const entry = counts.get(tagKey(tag));
      if (entry) entry.count++;
      else counts.set(tagKey(tag), { tag, count: 1 });
    }
    return [...counts.values()].sort((a, b) => a.tag.localeCompare(b.tag));
  }, [notes]);

  return (
    <details className="section" open>
      <summary>
        Tags <span className="count">{tags.length}</span>
      </summary>
      {tags.length === 0 && (
        <p className="section-hint">Tags of your notes appear here. Write them at the bottom of a note.</p>
      )}
      <ul className="rows">
        {tags.map(({ tag, count }) => (
          <li key={tagKey(tag)} className="row">
            <span className="row-text has-count">
              <span className="tag" title={tag}>
                {tag}
              </span>{" "}
              <span className="count">{count}</span>
            </span>
            <button
              className="button is-small"
              aria-label={`Group all notes tagged ${tag}`}
              title={`Group all notes tagged "${tag}"`}
              onClick={() => {
                const id = groupTag(tag);
                const frame = id && groupFrames(useApp.getState().board).get(id);
                if (frame) view.showBox(frame);
              }}
            >
              Group all
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
