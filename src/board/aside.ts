import { cardsById, itemOf, shiftCards } from "./cards";
import { overlaps, union } from "./geometry";
import { changeGroup, COLLAPSED_SIZE, groupBox, groupFrames, moveGroup, shiftToRoom } from "./groups";
import type { Aside, AsideStep, Board, KnownPlaces, Point, Rect } from "./types";

/*
 * An open group needs more room than the small card that it was. What lies there makes room
 * and comes back when the group is closed. What moves is a note with its photos, a photo by
 * itself, or another group as a whole; each has one box here, by its id.
 */

/** Opens a group. It stays where it is, and what is in its way moves to the nearest free place. */
export function openGroup(board: Board, id: string): Board {
  if (!board.groups[id]?.collapsed) return board;
  const next = changeGroup(board, id, { collapsed: false });
  const frame = groupFrames(next).get(id)!;
  const before = seenBoxes(board);
  const inTheWay: string[] = [];
  /** Hidden notes count as well, because they come back. */
  const taken: Rect[] = [frame];
  const wholeBoxes = boxesOf(next, true);
  for (const [other, box] of before) {
    if (other === id) continue;
    if (overlaps(box, frame)) inTheWay.push(other);
    else taken.push(wholeBoxes.get(other)!);
  }

  // What is near the edge goes first, so that it only makes a small step.
  const lengths = new Map(
    inTheWay.map((other) => {
      const { x, y } = shiftToRoom(wholeBoxes.get(other)!, [frame]);
      return [other, Math.hypot(x, y)];
    }),
  );
  inTheWay.sort((a, b) => lengths.get(a)! - lengths.get(b)!);
  const ways = new Map<string, Point>();
  for (const other of inTheWay) {
    const box = wholeBoxes.get(other)!;
    const way = shiftToRoom(box, taken);
    ways.set(other, way);
    taken.push({ ...box, x: box.x + way.x, y: box.y + way.y });
  }

  const steps = new Map<string, readonly AsideStep[]>();
  for (const other of inTheWay) {
    const known = board.aside?.moved[other];
    const { x, y } = ways.get(other)!;
    const earlier = known && isInPlace(board, other, known.places) ? known.steps : [];
    const over = [...before].filter(([key, box]) => key !== other && overlaps(box, before.get(other)!));
    const step = { groupId: id, back: { x: 0, y: 0 }, over: over.map(([key]) => key) };
    const all = [...earlier, step];
    steps.set(
      other,
      all.map((step) => ({ ...step, back: { x: step.back.x - x, y: step.back.y - y } })),
    );
  }
  return movedBy(next, ways, steps, [...stillOpened(board), id]);
}

/** Closes a group. What has made room for it goes back, unless the user has moved it or its place is taken. */
export function closeGroup(board: Board, id: string): Board {
  const next = changeGroup(board, id, { collapsed: true });
  if (next === board || !board.aside) return next;
  const { moved } = board.aside;
  const opened = stillOpened(board).filter((other) => other !== id);
  const boxes = seenBoxes(next);
  const isAside = (other: string) => isInPlace(next, other, moved[other]?.places);

  /** The steps that something can take back now, the oldest first: it leads to where the user had put it. */
  const wishes = new Map<string, number[]>();
  const steps = new Map<string, readonly AsideStep[]>();
  for (const [other, { steps: all }] of Object.entries(moved)) {
    if (!isAside(other)) continue;
    steps.set(other, all);
    const due = all.flatMap(({ groupId }, index) => (groupId === id || groupId === null ? [index] : []));
    if (due.length > 0) wishes.set(other, due);
  }

  // All of them try at once, because each may lie where another one was. Who finds its place
  // taken tries a later one or stays, and may then be in the way of others.
  const tries = new Map([...wishes.keys()].map((other) => [other, 0]));
  const wish = (other: string) => wishes.get(other)?.[tries.get(other)!];
  const boxAt = (other: string, step: AsideStep) => {
    const box = boxes.get(other)!;
    return { ...box, x: box.x + step.back.x, y: box.y + step.back.y };
  };
  const target = (other: string) => {
    const index = wish(other);
    return index === undefined ? boxes.get(other)! : boxAt(other, steps.get(other)![index]!);
  };
  const targets = new Map([...boxes.keys()].map((other) => [other, target(other)]));
  const blocking = (other: string, step: AsideStep, box = boxAt(other, step)) => {
    return [...targets].flatMap(([key, taken]) =>
      key !== other && overlaps(box, taken) && !step.over.includes(key) ? [key] : [],
    );
  };
  for (let isSettled = false; !isSettled; ) {
    isSettled = true;
    for (const other of wishes.keys()) {
      for (let index; (index = wish(other)) !== undefined; isSettled = false) {
        if (blocking(other, steps.get(other)![index]!).length === 0) break;
        tries.set(other, tries.get(other)! + 1);
        targets.set(other, target(other));
      }
    }
  }
  // Who was in the way of others may have stayed itself, and then they have their place after all.
  for (let isSettled = false; !isSettled; ) {
    isSettled = true;
    for (const [other, due] of wishes) {
      const better = due.slice(0, tries.get(other)).findIndex((index) => blocking(other, steps.get(other)![index]!).length === 0);
      if (better < 0) continue;
      tries.set(other, better);
      targets.set(other, target(other));
      isSettled = false;
    }
  }

  const ways = new Map<string, Point>();
  // With all groups closed there is nothing more to wait for.
  const isLast = Object.values(next.groups).every(({ collapsed }) => collapsed);
  /** Whether it is there only until some group is closed. */
  const isForNow = (other: string) =>
    isAside(other) || opened.includes(other);
  for (const [other, due] of wishes) {
    const all = steps.get(other)!;
    const reached = wish(other);
    const way = reached === undefined ? { x: 0, y: 0 } : all[reached]!.back;
    if (reached !== undefined) ways.set(other, way);
    const left = all.slice(0, reached);
    // From the last one, so that the places of the others stay the same.
    for (const index of due.filter((index) => index < left.length).reverse()) {
      const step = left[index]!;
      const above = left[index + 1];
      if (above) left[index + 1] = { ...above, back: step.back, over: step.over };
      // An open group may have room there as soon as it is closed itself.
      const smallest = next.groups[other] ? { ...boxAt(other, step), ...COLLAPSED_SIZE } : undefined;
      const waits = !above && !isLast && blocking(other, step, smallest).every(isForNow);
      left.splice(index, 1, ...(waits ? [{ ...step, groupId: null }] : []));
    }
    steps.set(
      other,
      left.map((step) => ({ ...step, back: { x: step.back.x - way.x, y: step.back.y - way.y } })),
    );
  }
  return movedBy(next, ways, steps, opened);
}

/** The groups that others have made room for and that are still where they were opened. */
function stillOpened(board: Board): string[] {
  return Object.entries(board.aside?.opened ?? {}).flatMap(([id, places]) =>
    isInPlace(board, id, places) ? [id] : [],
  );
}

/** Moves things and remembers where they are now and the way back. */
function movedBy(
  board: Board,
  ways: ReadonlyMap<string, Point>,
  steps: ReadonlyMap<string, readonly AsideStep[]>,
  opened: readonly string[],
): Board {
  let next = board;
  const cards = [...ways].filter(([id]) => !board.groups[id]);
  if (cards.length > 0) next = shiftCards(next, new Map(cards));
  for (const [id, way] of ways) if (board.groups[id]) next = moveGroup(next, id, way);
  if (ways.size > 0) next = moveDeleted(next, ways);

  const places = placesIn(next);
  const moved: Record<string, Aside["moved"][string]> = {};
  for (const [id, known] of Object.entries(board.aside?.moved ?? {})) {
    // Otherwise the user has moved it or put it in a group, or it is gone.
    if (isInPlace(board, id, known.places)) moved[id] = { ...known, places: places.get(id)! };
  }
  for (const [id, left] of steps) {
    if (left.length > 0) moved[id] = { places: places.get(id)!, steps: left };
    else delete moved[id];
  }
  return { ...next, aside: { moved, opened: Object.fromEntries(opened.map((id) => [id, places.get(id)!])) } };
}

/** Takes along what was deleted from the groups and notes that move, for the time when it is restored. */
function moveDeleted(board: Board, ways: ReadonlyMap<string, Point>): Board {
  const shifted = <T extends Point>(item: T, way: Point): T => ({ ...item, x: item.x + way.x, y: item.y + way.y });
  const deleted = { ...board.deleted };
  for (const [id, entry] of Object.entries(deleted)) {
    const way = ways.get(entry.note.groupId ?? "");
    if (way) deleted[id] = { ...entry, note: shifted(entry.note, way) };
  }
  const deletedPhotos = { ...board.deletedPhotos };
  for (const [id, entry] of Object.entries(deletedPhotos)) {
    const { noteId, groupId } = entry.photo;
    const note = noteId ? (board.notes[noteId] ?? board.deleted[noteId]?.note) : undefined;
    const way = ways.get(note?.groupId ?? groupId ?? noteId ?? id);
    if (!way) continue;
    // On a note its place is given from the note.
    const photo = noteId ? entry.photo : shifted(entry.photo, way);
    deletedPhotos[id] = { ...entry, photo, place: shifted(entry.place, way) };
  }
  return { ...board, deleted, deletedPhotos };
}

/** What can be seen of everything that would move as one. */
const seenBoxes = (board: Board) => boxesOf(board, false);

function boxesOf(board: Board, withHidden: boolean): Map<string, Rect> {
  const boxes = new Map<string, Rect>();
  for (const [id, card] of cardsById(board)) if (!card.groupId) boxes.set(id, card);
  for (const [id, frame] of groupFrames(board)) {
    const box = groupBox(board.groups[id]!, frame);
    boxes.set(id, withHidden ? union(box, frame) : box);
  }
  return boxes;
}

/** Where all notes and photos are, by the id of what moves as one with them. */
function placesIn(board: Board): Map<string, Record<string, Point>> {
  const places = new Map<string, Record<string, Point>>();
  for (const { id, groupId } of cardsById(board).values()) {
    const { x, y } = itemOf(board, id)!;
    const known = places.get(groupId ?? id) ?? {};
    known[id] = { x, y };
    places.set(groupId ?? id, known);
  }
  return places;
}

/**
 * Whether something is where it was put. What was added to a group or is gone from it makes no
 * difference. When nothing is left that was put there, the group counts as moved by the user.
 */
function isInPlace(board: Board, id: string, places: KnownPlaces | undefined): boolean {
  const known = Object.entries(places ?? {}).filter(([cardId]) => {
    const card = cardsById(board).get(cardId);
    return card && (card.groupId ?? cardId) === id;
  });
  return (
    known.length > 0 &&
    known.every(([cardId, { x, y }]) => {
      const item = itemOf(board, cardId)!;
      return item.x === x && item.y === y;
    })
  );
}
