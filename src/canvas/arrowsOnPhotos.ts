import { Boxes, overlaps, padded, union } from "../board/geometry";
import type { Point, Rect } from "../board/types";
import { END_LENGTH } from "./arrowPath";
import { pictureOf, type ArrowPicture } from "./arrowPicture";
import type { CanvasEdge } from "./edges";
import type { CanvasNode, PhotoNodeType } from "./nodes";

/*
 * Arrows lie under the notes and photos. A photo that sticks to a note can cover the dot
 * where an arrow ends, and then nobody could see where it leads. Such a photo draws the
 * arrow once more on itself. So the arrow is seen exactly where the photo covers it, and
 * the mouse still finds the photo there.
 */

export interface ArrowOnPhoto {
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

/** Gives the same nodes, but photos have the arrows whose ends they cover. What has not changed keeps its identity. */
export function createArrowsOnPhotosBuilder(): (nodes: CanvasNode[], edges: CanvasEdge[]) => CanvasNode[] {
  const pictures = new WeakMap<object, Known>();
  const built = new WeakMap<CanvasNode, PhotoNodeType>();
  let previous = new Map<string, ArrowOnPhoto[]>();

  const draw = (data: NonNullable<CanvasEdge["data"]>, from: Rect, to: Rect): ArrowPicture => {
    const old = pictures.get(data);
    if (old && isSame(old.from, from) && isSame(old.to, to)) return old.picture;
    const picture = pictureOf(data, from, to);
    pictures.set(data, { from, to, picture });
    return picture;
  };

  return (nodes, edges) => {
    const covering = nodes.filter(
      (node): node is PhotoNodeType => node.type === "photo" && node.data.photo.noteId !== null,
    );
    const next = new Map<string, ArrowOnPhoto[]>();
    if (covering.length > 0 && edges.length > 0) {
      const rects = new Map(nodes.map((node) => [node.id, rectOfNode(node)]));
      const nearPhotos = new Boxes(covering.map(({ id }) => padded(rects.get(id)!, END_REACH)));
      for (const edge of edges) {
        const [from, to] = [rects.get(edge.source)!, rects.get(edge.target)!];
        if (!nearPhotos.meet(from) && !nearPhotos.meet(to)) continue;
        const picture = draw(edge.data!, from, to);
        const [start, end] = endsOf(picture.points);
        for (const { id } of covering) {
          const rect = rects.get(id)!;
          // At its own dot an arrow only touches a photo.
          const isCovered =
            (id !== edge.source && overlaps(start, rect)) || (id !== edge.target && overlaps(end, rect));
          if (!isCovered) continue;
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
      if (!arrows || node.type !== "photo") return node;
      const old = built.get(node);
      if (old?.data.arrows === arrows) return old;
      const photo = { ...node, data: { ...node.data, arrows } };
      built.set(node, photo);
      return photo;
    });
  };
}

function rectOfNode({ position, width, height }: CanvasNode): Rect {
  return { ...position, width: width!, height: height! };
}

/** The boxes around the first and the last piece, each as large as a head. */
function endsOf(points: Point[]): [Rect, Rect] {
  const box = (tip: Point, next: Point): Rect => {
    const length = Math.hypot(next.x - tip.x, next.y - tip.y) || 1;
    const part = Math.min(1, END_LENGTH / length);
    const base = { x: tip.x + (next.x - tip.x) * part, y: tip.y + (next.y - tip.y) * part };
    const empty = { width: 0, height: 0 };
    return padded(union({ ...tip, ...empty }, { ...base, ...empty }), 1);
  };
  return [box(points[0]!, points[1] ?? points[0]!), box(points.at(-1)!, points.at(-2) ?? points[0]!)];
}

function isSame(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function isSameList(a: ArrowOnPhoto[], b: ArrowOnPhoto[]): boolean {
  return (
    a.length === b.length &&
    a.every(({ id, selected, picture }, index) => {
      const other = b[index]!;
      return id === other.id && selected === other.selected && picture === other.picture;
    })
  );
}
