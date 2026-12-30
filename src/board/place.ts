import { cardsById, cardsOf, shiftCards, type Card } from "./cards";
import { Boxes, findFreeSpot, GAP, nearestPlace, NOTE_WIDTH, overlaps, padded, union } from "./geometry";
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
import type { Board, Point, Rect } from "./types";

/** How many steps away from its place a layout may end up, before it is taken apart or put outside. */
const RINGS = 12;
const REACH = (RINGS * (NOTE_WIDTH + GAP)) / 2;

/** Cards that keep their places to each other: those of one group, or a single one. */
interface Unit {
  cards: Card[];
  /** For cards of a group that is on the board: how far the group has moved since. */
  shift: Point | null;
}

/**
 * Adds the notes and photos of another board to this one so that they cover nothing. They
 * keep their layout to each other and stay as close as possible to where they were; only
 * when there is no room for that, those of a group on this board and all others are placed
 * separately. An open group on this board that has no room for what joins it moves with it.
 * In a collapsed one they only keep clear of what is in it, because everything else makes
 * room when it opens.
 *
 * They have the ids of the groups that they will be in. `shifts` has the groups
 * of those that are on this board already.
 */
export function placeItems(
  board: Board,
  arrivals: Board,
  shifts: ReadonlyMap<string, Point>,
): Board {
  const all = toUnits(cardsOf(arrivals), shifts);
  const start = all.find((unit) => unit.shift)?.shift ?? { x: 0, y: 0 };
  const isHidden = ({ cards: [card], shift }: Unit) => shift && board.groups[card!.groupId!]!.collapsed;
  let next = board;
  for (const unit of all.filter(isHidden)) next = joinHidden(next, arrivals, unit);
  const units = untangled(all.filter((unit) => !isHidden(unit)));
  if (units.length === 0) return next;
  const joining = units.filter((unit) => unit.shift);
  const free = units.filter((unit) => !unit.shift);

  const shared = findShift(next, units, start);
  if (shared) return withUnits(next, arrivals, units, shared);

  for (const unit of joining) next = join(next, arrivals, unit);
  if (free.length === 0) return next;
  const alone = joining.length > 0 ? findShift(next, free, { x: 0, y: 0 }) : undefined;
  return withUnits(next, arrivals, free, alone ?? shiftOutside(next, free));
}

function toUnits(cards: Card[], shifts: ReadonlyMap<string, Point>): Unit[] {
  const units: Unit[] = [];
  const ofGroup = new Map<string, Unit>();
  for (const card of cards) {
    const known = card.groupId && ofGroup.get(card.groupId);
    if (known) {
      known.cards.push(card);
      continue;
    }
    const unit = { cards: [card], shift: (card.groupId && shifts.get(card.groupId)) || null };
    units.push(unit);
    if (card.groupId) ofGroup.set(card.groupId, unit);
  }
  return units;
}

/** What the unit takes up: the card, or the frame of the group. */
function boxOf({ cards }: Unit): Rect {
  const box = cards.reduce<Rect>(union, cards[0]!);
  return cards[0]!.groupId ? framed(box) : box;
}

function moved(cards: Card[], { x, y }: Point): Card[] {
  return x === 0 && y === 0 ? cards : cards.map((card) => ({ ...card, x: card.x + x, y: card.y + y }));
}

/** The user may have put cards on top of each other. Whatever covers something moves off it. */
function untangled(units: Unit[]): Unit[] {
  const tidy = units.map(untangledCards);
  const steps = stepsApart(tidy.map(boxOf));
  return tidy.map((unit, index) => ({ ...unit, cards: moved(unit.cards, steps[index]!) }));
}

function untangledCards(unit: Unit): Unit {
  const steps = stepsApart(unit.cards);
  return { ...unit, cards: unit.cards.flatMap((card, index) => moved([card], steps[index]!)) };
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
  const present = cardsOf(board);
  const boxes = units.filter((unit) => !unit.shift).map(boxOf);
  const growing = units
    .filter((unit) => unit.shift)
    .map((unit) => ({
      shift: unit.shift!,
      frame: frames.get(unit.cards[0]!.groupId!)!,
      cards: unit.cards,
      members: present.filter(({ groupId }) => groupId === unit.cards[0]!.groupId),
    }));
  const growingFrames = new Set(growing.map(({ frame }) => frame));
  const fixed: Rect[] = [
    ...present.filter((card) => !card.groupId),
    ...[...frames.values()].filter((frame) => !growingFrames.has(frame)),
  ];

  return nearestPlace(start, RINGS, (shift) => {
    // Far from the others in it, a note would make its group huge.
    const isFar = growing.some(
      (group) =>
        Math.abs(shift.x - group.shift.x) > REACH || Math.abs(shift.y - group.shift.y) > REACH,
    );
    if (isFar) return false;
    // Where the cards were before, they may be as close to others as the user has put them.
    const space = shift.x === start.x && shift.y === start.y ? 0 : GAP / 2;
    const at = (rect: Rect) =>
      padded({ ...rect, x: rect.x + shift.x, y: rect.y + shift.y }, space);

    const grown = growing.map(({ frame, cards, members }) => {
      const added = cards.map(at);
      const box = union(frame, framed(added.reduce(union)));
      return { frame, added, members, box };
    });
    const isClear = boxes.every((box) => {
      const place = at(box);
      return ![...grown.map((group) => group.box), ...fixed].some((rect) => overlaps(rect, place));
    });
    if (!isClear) return false;
    return grown.every(({ frame, added, members, box }, index) => {
      const others = grown.filter((_, other) => other !== index);
      const covers = (rect: Rect) => added.some((card) => overlaps(rect, card));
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

/** Adds cards to a group on the board: together, or else one by one, or else the group moves. */
function join(board: Board, arrivals: Board, unit: Unit): Board {
  const shift = findShift(board, [unit], unit.shift!);
  if (shift) return withUnits(board, arrivals, [unit], shift);
  return joinOneByOne(board, arrivals, unit) ?? joinAndMove(board, arrivals, unit);
}

/** Each card goes as close as possible to where it was. This has to be fast for hundreds of them. */
function joinOneByOne(board: Board, arrivals: Board, unit: Unit): Board | undefined {
  const space = spaceAround(board, unit.cards[0]!.groupId!);
  const placed: Card[] = [];
  for (const card of moved(unit.cards, unit.shift!)) {
    const { width, height } = card;
    const isFree = (at: Point) =>
      isClear(space, padded({ ...at, width, height }, at.x === card.x && at.y === card.y ? 0 : GAP / 2));
    const place = nearestPlace(card, RINGS, isFree) ?? findRoom(space, { width, height }, card);
    if (!place) return undefined;
    addMember(space, { ...place, width, height });
    placed.push({ ...card, ...place });
  }
  return withCards(board, arrivals, placed);
}

/** The group is closed in, so it moves as a whole to where it has room for everything in it. */
function joinAndMove(board: Board, arrivals: Board, unit: Unit): Board {
  const groupId = unit.cards[0]!.groupId!;
  const { members, others } = spaceAround(board, groupId);
  const joined = withUnits(board, arrivals, [unit], shiftOff(members, unit));
  return moveGroup(joined, groupId, shiftToRoom(groupFrames(joined).get(groupId)!, others));
}

/** Adds cards to a collapsed group. It does not matter yet what else lies there. */
function joinHidden(board: Board, arrivals: Board, unit: Unit): Board {
  const tidy = untangledCards(unit);
  const members = cardsOf(board).filter(({ groupId }) => groupId === unit.cards[0]!.groupId);
  return withUnits(board, arrivals, [tidy], shiftOff(members, tidy));
}

/** The shortest way for the cards to where they cover nothing in their group. */
function shiftOff(members: Rect[], { cards, shift }: Unit): Point {
  const rects: Rect[] = cards;
  const covered = new Boxes(members);
  return (
    nearestPlace(shift!, RINGS, ({ x, y }) => {
      const space = x === shift!.x && y === shift!.y ? 0 : GAP / 2;
      return !rects.some((rect) =>
        covered.meet(padded({ ...rect, x: rect.x + x, y: rect.y + y }, space)),
      );
    }) ?? shiftBeside(members.reduce(union), rects.reduce(union))
  );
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

function withUnits(board: Board, arrivals: Board, units: Unit[], shift: Point): Board {
  return withCards(board, arrivals, units.flatMap((unit) => moved(unit.cards, shift)));
}

/** Takes over the notes and photos of the cards, at the places where the cards are now. */
function withCards(board: Board, arrivals: Board, cards: Card[]): Board {
  const before = cardsById(arrivals);
  const ways = cards.map(({ id, x, y }) => {
    const from = before.get(id)!;
    return [id, { x: x - from.x, y: y - from.y }] as const;
  });
  const { notes, photos } = shiftCards(arrivals, new Map(ways));
  const isHere = new Set(cards.map((card) => card.id));
  const here = <T>(items: Readonly<Record<string, T>>, cardOf: (item: T) => string) =>
    Object.fromEntries(Object.entries(items).filter(([, item]) => isHere.has(cardOf(item))));
  return {
    ...board,
    notes: { ...board.notes, ...here(notes, (note) => note.id) },
    photos: { ...board.photos, ...here(photos, (photo) => photo.noteId ?? photo.id) },
  };
}
