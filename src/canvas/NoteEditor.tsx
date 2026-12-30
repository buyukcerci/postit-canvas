import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { addTags } from "../board/text";
import type { Note } from "../board/types";
import { stopEditing, useApp, writeNote, type EditField } from "../state/store";
import { fieldIsGone, onTextKeyDown, textForNote } from "./textField";

/**
 * The note while it is being written. Every keystroke goes straight to the board, so there is
 * nothing to lose. Only signs with nothing in them yet, as after Ctrl+B, stay in the field.
 */
export function NoteEditor({ note, field }: { note: Note; field: EditField }) {
  const root = useRef<HTMLElement>(null);
  const body = useApp((state) => state.board.notes[note.id]?.body ?? note.body);
  const [draft, setDraft] = useState({ text: body, body });
  // The note can also change from elsewhere, for example with the undo button.
  const text = draft.body === body ? draft.text : body;

  const onBodyChange = ({ currentTarget: field, nativeEvent }: ChangeEvent<HTMLTextAreaElement>) => {
    const isHistory = nativeEvent instanceof InputEvent && nativeEvent.inputType.startsWith("history");
    const body = textForNote(field, text, isHistory);
    setDraft({ text: field.value, body });
    writeNote(note.id, { body });
  };

  useEffect(() => {
    const input = root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[data-field="${field}"]`,
    );
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [field]);
  useEffect(() => fieldIsGone, []);

  const onKeyDown = (event: KeyboardEvent) => {
    const done = event.key === "Escape" || (event.key === "Enter" && (event.ctrlKey || event.metaKey));
    if (!done || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    const node = root.current?.closest<HTMLElement>(".react-flow__node");
    stopEditing();
    // Keeps the keyboard on the note: arrow keys move it, Delete deletes it.
    node?.focus({ preventScroll: true });
  };

  return (
    <article ref={root} className="note is-editing nopan nowheel" onKeyDown={onKeyDown}>
      <input
        className="note-title nodrag"
        data-field="title"
        aria-label="Title"
        placeholder="Title"
        value={note.title}
        onChange={(event) => writeNote(note.id, { title: event.target.value })}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
          if (event.nativeEvent.isComposing) return;
          event.preventDefault();
          root.current?.querySelector("textarea")?.focus();
        }}
      />
      <textarea
        className="note-body nodrag"
        data-field="body"
        aria-label="Text"
        placeholder="Write something…"
        value={text}
        onChange={onBodyChange}
        onKeyDown={onTextKeyDown}
      />
      <TagInput note={note} />
    </article>
  );
}

function TagInput({ note }: { note: Note }) {
  const [draft, setDraft] = useState("");
  const latest = useRef("");
  latest.current = draft;

  const add = () => {
    const text = latest.current;
    latest.current = "";
    setDraft("");
    const current = useApp.getState().board.notes[note.id];
    if (current && text.trim()) writeNote(note.id, { tags: addTags(current.tags, text) });
  };
  // A tag that was typed but not confirmed still counts when the editor closes.
  const addRef = useRef(add);
  addRef.current = add;
  useEffect(() => () => addRef.current(), []);

  return (
    <div className="note-tags nodrag">
      {note.tags.map((tag) => (
        <button
          key={tag}
          type="button"
          className="tag is-removable"
          aria-label={`Remove tag ${tag}`}
          title="Remove tag"
          onClick={() => writeNote(note.id, { tags: note.tags.filter((other) => other !== tag) })}
        >
          {tag} <span aria-hidden>×</span>
        </button>
      ))}
      <input
        className="tag-input"
        data-field="tags"
        aria-label="Add a tag"
        placeholder={note.tags.length ? "Add tag" : "Add tags, separated by commas"}
        value={draft}
        onChange={(event) => {
          latest.current = event.target.value;
          if (event.target.value.includes(",")) add();
          else setDraft(event.target.value);
        }}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            add();
          } else if (event.key === "Backspace" && !draft && note.tags.length > 0) {
            writeNote(note.id, { tags: note.tags.slice(0, -1) });
          }
        }}
      />
    </div>
  );
}
