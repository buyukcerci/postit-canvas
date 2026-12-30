import {
  Boxes,
  findFreeSpot,
  GAP,
  nearestPlace,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  noteRect,
  overlaps,
  padded,
  union,
} from "./geometry";
import {
  addMember,
  findRoom,
  framed,
  groupFrames,
  isClear,
  moveGroup,
  shiftToRoom,
  spaceAround,
  takenRects,
} from "./groups";
import type { Board, Note, Point, Rect } from "./types";

/** How many steps away from its place a layout may end up, before it is taken apart or put outside. */
const RINGS = 12;
const REACH = (RINGS * (NOTE_WIDTH + GAP)) / 2;

/** Notes that keep their places to each other: those of one group, or a single note. */
interface Unit {
  notes: Note[];
  /** For notes of a group that is on the board: how far the group has moved since. */
  shift: Point | null;
}

/**
 * Adds notes to the board so that they cover nothing. They keep their layout to each
 * other and stay as close as possible to where they were; only when there is no room
 * for that, the notes of a group on the board and all others are placed separately.
 * A group on the board that has no room for its notes moves with them.
 *
 * The notes have the ids of the groups that they will be in. `shifts` has the groups
 * of those that are on the board already.
 */
export function placeNotes(
  board: Board,
  arrivals: Note[],
  shifts: ReadonlyMap<string, Point>,
): Board {
  const units = untangled(toUnits(arrivals, shifts));
  const joining = units.filter((unit) => unit.shift);
  const free = units.filter((unit) => !unit.shift);

  const shared = findShift(board, units, joining[0]?.shift ?? { x: 0, y: 0 });
  if (shared) return withNotes(board, units, shared);

  let next = board;
  for (const unit of joining) next = join(next, unit);
  if (free.length === 0) return next;
  const alone = joining.length > 0 ? findShift(next, free, { x: 0, y: 0 }) : undefined;
  return withNotes(next, free, alone ?? shiftOutside(next, free));
}

function toUnits(notes: Note[], shifts: ReadonlyMap<string, Point>): Unit[] {
  const units: Unit[] = [];
  const ofGroup = new Map<string, Unit>();
  for (const note of notes) {
    const known = note.groupId && ofGroup.get(note.groupId);
    if (known) {
      known.notes.push(note);
      continue;
    }
    const unit = { notes: [note], shift: (note.groupId && shifts.get(note.groupId)) || null };
    units.push(unit);
    if (note.groupId) ofGroup.set(note.groupId, unit);
  }
  return units;
}

/** What the unit takes up: the note, or the frame of the group. */
function boxOf({ notes }: Unit): Rect {
  const box = notes.map(noteRect).reduce(union);
  return notes[0]!.groupId ? framed(box) : box;
}

function moved(notes: Note[], { x, y }: Point): Note[] {
  return x === 0 && y === 0 ? notes : notes.map((note) => ({ ...note, x: note.x + x, y: note.y + y }));
}

/** The user may have put notes on top of each other. Whatever covers something moves off it. */
function untangled(units: Unit[]): Unit[] {
  const tidy = units.map((unit) => {
    const steps = stepsApart(unit.notes.map(noteRect));
    return { ...unit, notes: unit.notes.flatMap((note, index) => moved([note], steps[index]!)) };
  });
  const steps = stepsApart(tidy.map(boxOf));
  return tidy.map((unit, index) => ({ ...unit, notes: moved(unit.notes, steps[index]!) }));
}

/** How far each box has to move so that none covers another one. Large boxes stay rather than small ones. */
function stepsApart(boxes: Rect[]): Point[] {
  const steps = boxes.map(() => ({ x: 0, y: 0 }));
  const size = (index: number) => boxes[index]!.width * boxes[index]!.height;
  const order = boxes.map((_, index) => index).sort((a, b) => size(b) - size(a));
  const places = [...boxes];
  const settled = new Boxes();
  for (const index of order) {
    const box = boxes[index]!;
    if (settled.meet(box)) {
      const place = findFreeSpot(box, box, places.filter((_, other) => other !== index));
      places[index] = { ...box, ...place };
      steps[index] = { x: place.x - box.x, y: place.y - box.y };
    }
    settled.add(places[index]!);
  }
  return steps;
}

/** The shortest way to move all units together to where they cover nothing. */
function findShift(board: Board, units: Unit[], start: Point): Point | undefined {
  const frames = groupFrames(board);
  const boxes = units.filter((unit) => !unit.shift).map(boxOf);
  const growing = units
    .filter((unit) => unit.shift)
    .map((unit) => ({
      shift: unit.shift!,
      frame: frames.get(unit.notes[0]!.groupId!)!,
      notes: unit.notes.map(noteRect),
      members: Object.values(board.notes)
        .filter(({ groupId }) => groupId === unit.notes[0]!.groupId)
        .map(noteRect),
    }));
  const growingFrames = new Set(growing.map(({ frame }) => frame));
  const fixed = [
    ...Object.values(board.notes)
      .filter((note) => !note.groupId)
      .map(noteRect),
    ...[...frames.values()].filter((frame) => !growingFrames.has(frame)),
  ];

  return nearestPlace(start, RINGS, (shift) => {
    // Far from the others in it, a note would make its group huge.
    const isFar = growing.some(
      (group) =>
        Math.abs(shift.x - group.shift.x) > REACH || Math.abs(shift.y - group.shift.y) > REACH,
    );
    if (isFar) return false;
    // Where the notes were before, they may be as close to others as the user has put them.
    const space = shift.x === start.x && shift.y === start.y ? 0 : GAP / 2;
    const at = (rect: Rect) =>
      padded({ ...rect, x: rect.x + shift.x, y: rect.y + shift.y }, space);

    const grown = growing.map(({ frame, notes, members }) => {
      const added = notes.map(at);
      const box = union(frame, framed(notes.map((rect) => at(rect)).reduce(union)));
      return { frame, added, members, box };
    });
    const isClear = boxes.every((box) => {
      const place = at(box);
      return ![...grown.map((group) => group.box), ...fixed].some((rect) => overlaps(rect, place));
    });
    if (!isClear) return false;
    return grown.every(({ frame, added, members, box }, index) => {
      const others = grown.filter((_, other) => other !== index);
      const covers = (rect: Rect) => added.some((note) => overlaps(rect, note));
      // What reached into the frame before is no reason against a place.
      const meets = (rect: Rect, before: Rect) => overlaps(rect, box) && !overlaps(before, frame);
      return (
        !members.some(covers) &&
        !fixed.some((rect) => covers(rect) || meets(rect, rect)) &&
        !others.some((other) => covers(other.box) || meets(other.box, other.frame))
      );
    });
  });
}

/** Adds notes to a group on the board: together, or else one by one, or else the group moves. */
function join(board: Board, unit: Unit): Board {
  const shift = findShift(board, [unit], unit.shift!);
  if (shift) return withNotes(board, [unit], shift);
  return joinOneByOne(board, unit) ?? joinAndMove(board, unit);
}

/** Each note goes as close as possible to where it was. This has to be fast for hundreds of them. */
function joinOneByOne(board: Board, unit: Unit): Board | undefined {
  const space = spaceAround(board, unit.notes[0]!.groupId!);
  const placed: Note[] = [];
  for (const note of moved(unit.notes, unit.shift!)) {
    const isFree = (at: Point) =>
      isClear(space, padded(noteRect(at), at.x === note.x && at.y === note.y ? 0 : GAP / 2));
    const size = { width: NOTE_WIDTH, height: NOTE_HEIGHT };
    const place = nearestPlace(note, RINGS, isFree) ?? findRoom(space, size, note);
    if (!place) return undefined;
    addMember(space, place);
    placed.push({ ...note, ...place });
  }
  return { ...board, notes: { ...board.notes, ...byId(placed) } };
}

/** The group is closed in, so it moves as a whole to where it has room for all of its notes. */
function joinAndMove(board: Board, unit: Unit): Board {
  const groupId = unit.notes[0]!.groupId!;
  const { members, others } = spaceAround(board, groupId);
  const rects = unit.notes.map(noteRect);
  const covered = new Boxes(members);
  const shift =
    nearestPlace(unit.shift!, RINGS, ({ x, y }) => {
      const space = x === unit.shift!.x && y === unit.shift!.y ? 0 : GAP / 2;
      return !rects.some((rect) =>
        covered.meet(padded({ ...rect, x: rect.x + x, y: rect.y + y }, space)),
      );
    }) ?? shiftBeside(members.reduce(union), rects.reduce(union));
  const joined = withNotes(board, [unit], shift);
  return moveGroup(joined, groupId, shiftToRoom(groupFrames(joined).get(groupId)!, others));
}

/** The shortest way to a place beside everything that is on the board. */
function shiftOutside(board: Board, units: Unit[]): Point {
  return shiftBeside(takenRects(board).reduce(union), units.map(boxOf).reduce(union));
}

/** The shortest way for a box to a place beside another one. */
function shiftBeside(all: Rect, box: Rect): Point {
  const ways = [
    { x: all.x + all.width + GAP - box.x, y: 0 },
    { x: all.x - GAP - box.width - box.x, y: 0 },
    { x: 0, y: all.y + all.height + GAP - box.y },
    { x: 0, y: all.y - GAP - box.height - box.y },
  ];
  const length = ({ x, y }: Point) => Math.abs(x + y);
  return ways.reduce((best, way) => (length(way) < length(best) ? way : best));
}

function withNotes(board: Board, units: Unit[], shift: Point): Board {
  const notes = units.flatMap((unit) => moved(unit.notes, shift));
  return { ...board, notes: { ...board.notes, ...byId(notes) } };
}

function byId(notes: Note[]): Record<string, Note> {
  return Object.fromEntries(notes.map((note) => [note.id, note]));
}
