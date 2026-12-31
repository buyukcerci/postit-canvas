import { Prec, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { toggleBox, type Mark } from "../board/markup";
import { hasNewLook, lookAt, showsStart, type ShownLine } from "./writing";

/** Draws the formats in the text field of an open note, with the same elements and classes as NoteText.tsx. */

const mark = (tagName: string) => Decoration.mark({ tagName });
const kinds: Record<Mark, Decoration> = { bold: mark("strong"), italic: mark("em"), strike: mark("s") };
const line = (name: string) => Decoration.line({ class: name });
const headings = { 1: line("text-heading is-h4"), 2: line("text-heading is-h5"), 3: line("text-heading is-h6") };
const item = line("text-item");
const checkedItem = line("text-item is-checked");
const blankLine = line("is-blank");
const content = Decoration.mark({ class: "text-item-content" });
const nothing = Decoration.replace({});

class Indent extends WidgetType {
  constructor(private spaces: string) {
    super();
  }
  override eq(other: Indent) {
    return other.spaces === this.spaces;
  }
  toDOM() {
    const indent = document.createElement("span");
    indent.className = "text-indent";
    indent.textContent = this.spaces;
    return indent;
  }
}

class Bullet extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const bullet = document.createElement("span");
    bullet.className = "text-bullet";
    return bullet;
  }
}

class Box extends WidgetType {
  constructor(private isChecked: boolean) {
    super();
  }
  override eq(other: Box) {
    return other.isChecked === this.isChecked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "text-box";
    box.checked = this.isChecked;
    box.tabIndex = -1;
    box.ariaLabel = "Done";
    // The keyboard and the cursor stay in the text.
    box.addEventListener("mousedown", (event) => event.preventDefault());
    box.addEventListener("click", (event) => {
      // The text decides how the box looks.
      event.preventDefault();
      tickAt(view, view.posAtDOM(box));
    });
    return box;
  }
  override ignoreEvent() {
    return true;
  }
}
/** Stands in a line in which all signs are hidden, or the cursor would have no place there. */
class Blank extends WidgetType {
  override eq() {
    return true;
  }
  toDOM() {
    const blank = document.createElement("span");
    blank.textContent = "\u200b";
    return blank;
  }
}
const blank = Decoration.widget({ widget: new Blank(), side: 1 });
const [bullet, box, checkedBox] = [new Bullet(), new Box(false), new Box(true)];

function tickAt(view: EditorView, place: number): void {
  const { from, text } = view.state.doc.lineAt(place);
  const { start } = lookAt(view.state, place);
  if (start?.kind !== "check") return;
  const changed = toggleBox(text, start.box)[start.box]!;
  const at = from + start.box;
  view.dispatch({ changes: { from: at, to: at + 1, insert: changed }, userEvent: "input.tick" });
}

interface Drawn {
  /** What the lines and items are made of. */
  lines: Range<Decoration>[];
  /** The formats in them. */
  marks: Range<Decoration>[];
}

function draw(view: EditorView): Drawn {
  const { state } = view;
  const drawn: Drawn = { lines: [], marks: [] };
  let end = -1;
  for (const { from, to } of view.visibleRanges) {
    for (let at = Math.max(from, end + 1); at <= to; at = end + 1) {
      const look = lookAt(state, at);
      end = look.to;
      drawLine(look, { from, to }, drawn);
    }
  }
  return drawn;
}

function drawLine(look: ShownLine, seen: { from: number; to: number }, { lines, marks }: Drawn): void {
  const { start, from, to } = look;
  if (start?.kind === "heading") {
    lines.push(headings[start.level].range(from));
    if (!showsStart(look)) lines.push(nothing.range(from, look.content));
  } else if (start && !showsStart(look)) {
    lines.push((start.checked ? checkedItem : item).range(from));
    const sign = from + start.indent.length;
    if (start.indent) lines.push(Decoration.replace({ widget: new Indent(start.indent) }).range(from, sign));
    const widget = start.kind === "list" ? bullet : start.checked ? checkedBox : box;
    lines.push(Decoration.replace({ widget }).range(sign, look.content));
    if (look.content < to) lines.push(content.range(look.content, to));
  }
  const hidden = look.hidden.reduce((size, sign) => size + sign.to - sign.from, 0);
  if (hidden > 0 && hidden === to - from) lines.push(blankLine.range(from), blank.range(to));
  // A line can be a megabyte long, and only a part of it is on the page.
  const isSeen = (from: number, to: number) => from <= seen.to && to >= seen.from;
  for (const pair of look.pairs) if (isSeen(pair.from, pair.to)) marks.push(kinds[pair.mark].range(pair.from, pair.to));
  for (const sign of look.hidden) {
    if (sign.from >= look.content && isSeen(sign.from, sign.to)) marks.push(nothing.range(sign.from, sign.to));
  }
}

export const looks: Extension = ViewPlugin.fromClass(
  class {
    lines!: DecorationSet;
    marks!: DecorationSet;
    constructor(view: EditorView) {
      this.draw(view);
    }
    draw(view: EditorView) {
      const { lines, marks } = draw(view);
      this.lines = Decoration.set(lines, true);
      this.marks = Decoration.set(marks, true);
    }
    update({ view, startState, state, docChanged, selectionSet, viewportChanged }: ViewUpdate) {
      if (docChanged || selectionSet || viewportChanged || hasNewLook(startState, state)) this.draw(view);
    }
  },
  {
    decorations: (plugin) => plugin.lines,
    // Elements with a higher precedence are inside of the others.
    provide: (plugin) => Prec.high(EditorView.decorations.of((view) => view.plugin(plugin)?.marks ?? Decoration.none)),
  },
);
