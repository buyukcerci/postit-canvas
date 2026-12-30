import { Fragment, memo } from "react";
import { readNote, type Block, type Item, type Span } from "../board/markup";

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
        <ItemView key={index} labelId={`text-${id}-${item.box}`} item={item} />
      ))}
    </ul>
  );
}

function ItemView({ labelId, item }: { labelId: string; item: Item }) {
  const { indent, checked, content } = item;
  return (
    <li className={checked ? "text-item is-checked" : "text-item"}>
      {indent && <span className="text-indent">{indent}</span>}
      {checked === null ? (
        <span className="text-bullet" aria-hidden />
      ) : (
        <input
          type="checkbox"
          className="text-box"
          aria-labelledby={labelId}
          checked={checked}
          disabled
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
