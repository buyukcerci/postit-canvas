import { Fragment, memo } from "react";
import { readNote, type Block, type Item, type Span } from "../board/markup";
import { tick } from "../state/store";

const elements = { bold: "strong", italic: "em", strike: "s" } as const;
/** The title of the note is an h3, and the headings in its text are below it. */
const headings = { 1: "h4", 2: "h5", 3: "h6" } as const;

/** The text of a note with its formats. It is made of text and elements only, never of HTML. */
export const NoteText = memo(function NoteText({ id, body }: { id: string; body: string }) {
  return readNote(id, body).map((block, index) => <BlockView key={index} id={id} block={block} />);
});

function BlockView({ id, block }: { id: string; block: Block }) {
  if (block.kind === "text") return <Spans spans={block.content} />;
  if (block.kind === "heading") {
    const Heading = headings[block.level];
    return (
      <Heading className="text-heading">
        <Spans spans={block.content} />
      </Heading>
    );
  }
  return (
    <ul className="text-list">
      {block.items.map((item, index) => (
        <ItemView key={index} noteId={id} item={item} />
      ))}
    </ul>
  );
}

function ItemView({ noteId, item }: { noteId: string; item: Item }) {
  const { indent, checked, box, content } = item;
  const labelId = `text-${noteId}-${box}`;
  return (
    <li className={checked ? "text-item is-checked" : "text-item"}>
      {indent && <span className="text-indent">{indent}</span>}
      {checked === null ? (
        <span className="text-bullet" aria-hidden />
      ) : (
        <input
          type="checkbox"
          className="text-box nodrag"
          aria-labelledby={labelId}
          checked={checked}
          onChange={() => tick(noteId, box)}
          // The box never takes the keyboard, so Delete, N and the others go on working on
          // the canvas, and a note that is open for writing stays open.
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          // For the canvas these would be clicks on the note.
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        />
      )}
      <span id={checked === null ? undefined : labelId} className="text-item-content">
        <Spans spans={content} />
      </span>
    </li>
  );
}

function Spans({ spans }: { spans: Span[] }) {
  return spans.map((span, index) => {
    if (typeof span === "string") return <Fragment key={index}>{span}</Fragment>;
    const Element = elements[span.mark];
    return (
      <Element key={index}>
        <Spans spans={span.content} />
      </Element>
    );
  });
}
