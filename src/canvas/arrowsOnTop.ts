import { Boxes, overlaps, padded, spaceBetween, union } from "../board/geometry";
import type { Point, Rect } from "../board/types";
import { END_LENGTH, isUnder } from "./arrowPath";
import { pictureOf, type ArrowPicture } from "./arrowPicture";
import type { CanvasEdge } from "./edges";
import type { CanvasNode } from "./nodes";

/*
 * Arrows lie under the notes and photos. A photo that sticks to a note can cover the dot
 * where an arrow ends, and then nobody could see where it leads. The same happens when the
 * two ends of an arrow touch or overlap. Whatever covers such an arrow draws it once more on
 * itself. So the arrow is seen exactly where it was covered, and the mouse still finds the
 * note or photo there. Everything else that lies over an arrow covers it.
 */

export interface ArrowOnTop {
  id: string;
  selected: boolean;
  picture: ArrowPicture;
}

/** More than the last piece of an arrow reaches out of the note where it ends. */
const END_REACH = 2 * END_LENGTH;

interface Known {
  from: Rect;
  to: Rect;
  picture: ArrowPicture;
}

/** Gives the same nodes, but some have the arrows that are drawn on them. What has not changed keeps its identity. */
export function createArrowsOnTopBuilder(): (nodes: CanvasNode[], edges: CanvasEdge[]) => CanvasNode[] {
  const pictures = new WeakMap<object, Known>();
  const built = new WeakMap<CanvasNode, CanvasNode>();
  let previous = new Map<string, ArrowOnTop[]>();

  const draw = (data: NonNullable<CanvasEdge["data"]>, from: Rect, to: Rect): ArrowPicture => {
    const old = pictures.get(data);
    if (old && isSame(old.from, from) && isSame(old.to, to)) return old.picture;
    const picture = pictureOf(data, from, to);
    pictures.set(data, { from, to, picture });
    return picture;
  };

  return (nodes, edges) => {
    const photos = nodes.filter((node) => node.type === "photo" && node.data.photo.noteId !== null);
    const next = new Map<string, ArrowOnTop[]>();
    if (edges.length > 0) {
      const rects = new Map(nodes.map((node) => [node.id, rectOfNode(node)]));
      const nearPhotos = new Boxes(photos.map(({ id }) => padded(rects.get(id)!, END_REACH)));
      for (const edge of edges) {
        const [from, to] = [rects.get(edge.source)!, rects.get(edge.target)!];
        const isNearPhoto = nearPhotos.meet(from) || nearPhotos.meet(to);
        // With space between them the ends cover nothing of their arrow.
        const isApart = spaceBetween(from, to) > 0;
        if (!isNearPhoto && isApart) continue;
        const picture = draw(edge.data!, from, to);
        const [start, end] = endsOf(picture.points);
        // At its own dot an arrow only touches the note or photo.
        const isCovering = (id: string) => {
          const rect = rects.get(id)!;
          return (id !== edge.source && overlaps(start, rect)) || (id !== edge.target && overlaps(end, rect));
        };
        const ends = [edge.source, edge.target];
        const covering = new Set(isNearPhoto ? photos.map(({ id }) => id).filter(isCovering) : []);
        if (!isApart && (ends.some(isCovering) || isUnder(picture.points, [from, to]))) {
          // Either may lie on the other one.
          for (const id of ends) covering.add(id);
        }
        for (const id of covering) {
          const arrows = next.get(id) ?? [];
          next.set(id, arrows);
          arrows.push({ id: edge.id, selected: edge.selected ?? false, picture });
        }
      }
    }
    for (const [id, arrows] of next) {
      const old = previous.get(id);
      if (old && isSameList(old, arrows)) next.set(id, old);
    }
    previous = next;
    if (next.size === 0) return nodes;

    return nodes.map((node) => {
      const arrows = next.get(node.id);
      if (!arrows) return node;
      const old = built.get(node);
      if (old?.data.arrows === arrows) return old;
      const drawn = { ...node, data: { ...node.data, arrows } } as CanvasNode;
      built.set(node, drawn);
      return drawn;
    });
  };
}

function rectOfNode({ position, width, height }: CanvasNode): Rect {
  return { ...position, width: width!, height: height! };
}

/** The boxes around the first and the last piece, each as large as a head. They begin at the tip and not behind it. */
function endsOf(points: Point[]): [Rect, Rect] {
  const box = (tip: Point, next: Point): Rect => {
    const length = Math.hypot(next.x - tip.x, next.y - tip.y) || 1;
    const at = (away: number): Rect => {
      const part = Math.min(1, away / length);
      return { x: tip.x + (next.x - tip.x) * part, y: tip.y + (next.y - tip.y) * part, width: 0, height: 0 };
    };
    return padded(union(at(1), at(END_LENGTH)), 1);
  };
  return [box(points[0]!, points[1] ?? points[0]!), box(points.at(-1)!, points.at(-2) ?? points[0]!)];
}

function isSame(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function isSameList(a: ArrowOnTop[], b: ArrowOnTop[]): boolean {
  return (
    a.length === b.length &&
    a.every(({ id, selected, picture }, index) => {
      const other = b[index]!;
      return id === other.id && selected === other.selected && picture === other.picture;
    })
  );
}
