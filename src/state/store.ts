import { create } from "zustand";
import { closeGroup, openGroup } from "../board/aside";
import {
  connect,
  createNote,
  deleteArrows,
  deleteItems,
  dropExpired,
  editNote,
  findArrow,
  moveEnds,
  putNote,
  restoreItem,
  reverseArrow,
  setDirected,
  type NoteText,
} from "../board/board";
import { cardIds, cardsOf, groupIdOf, itemOf, moveItems, rectOf } from "../board/cards";
import { asNew, offOthers } from "../board/copies";
import {
  centerOf,
  contains,
  findFreeSpot,
  NOTE_HEIGHT,
  NOTE_WIDTH,
  noteRect,
  overlapOf,
  overlaps,
} from "../board/geometry";
import {
  addToGroup,
  bundleArrows,
  changeGroup,
  createGroup,
  deleteGroups,
  dropIntoGroup,
  groupAt,
  groupByTag,
  groupFrames,
  groupName,
  hiddenIn,
  moveDeleted,
  photosOf,
  removeFromGroup,
  takenRects,
  withoutEmptyGroups,
} from "../board/groups";
import { toggleBox } from "../board/markup";
import { addBoard } from "../board/merge";
import { changePhoto, createPhoto, photoSize, putPhoto, stick, type Picture } from "../board/photos";
import { noteTitle } from "../board/text";
import {
  emptyBoard,
  type Board,
  type Group,
  type Point,
  type Side,
} from "../board/types";
import type { SaveStatus } from "../storage/autosave";
import type { Loaded, Notice, Settings } from "../storage/backend";

export type EditField = "title" | "body" | "tags" | "name";
interface Editing {
  id: string;
  field: EditField;
  at?: Point;
}

/** A board to go back to, and what was done after it. */
interface Step {
  board: Board;
  action: string;
  /** The groups that it moved itself, and not only out of the way of others. */
  groups: readonly string[];
}

export interface Toast {
  text: string;
  /** Offers to take the last step back. */
  canUndo: boolean;
}

/** What came of an export or import. The settings window shows it below the buttons. */
export interface TransferResult {
  text: string;
  /** A path or the message of the system. */
  detail: string | null;
  failed: boolean;
}

/** The content of a file, while the user decides what to do with it. */
export interface PendingImport {
  name: string;
  board: Board;
  savedAt: number | null;
  /** The names of the photos that would be shown as empty frames. */
  missing: string[];
}

/** "close" is the close button of the window, "quit" ends the app in any case. */
export type Leaving = "close" | "quit";

export interface AppState {
  board: Board;
  /** Older boards, the latest last. They share everything that did not change. */
  past: readonly Step[];
  /** Boards that were taken back, the next one to redo last. */
  future: readonly Step[];
  toast: Toast | null;
  /** Ids of everything that is selected on the canvas. */
  selection: ReadonlySet<string>;
  editing: Editing | null;
  /** The photo that is shown large over the window. */
  largePhoto: string | null;
  /** Goes up when picture files have come in, so that empty frames look for their picture again. */
  pictureRound: number;
  /** The groups that moved last because they had no room for added notes. They should be in view. */
  movedGroups: readonly string[];
  /** The groups that undo or redo has moved last. Some part of them should be in view. */
  returnedGroups: readonly string[];
  /** The canvas is usable only in "ready". */
  phase: { status: "loading" } | { status: "ready" } | Exclude<Loaded, { status: "ready" }>;
  settings: Settings;
  /** Without a tray icon nothing could bring a hidden window back. */
  hasTray: boolean;
  notice: Notice | null;
  saveStatus: SaveStatus;
  /** What the user wanted to do when the last changes could not be saved. */
  askBeforeClosing: Leaving | null;
  /**
   * The app ends as soon as all photos are added. When some could not be, it says which
   * ones and leaves it to the user.
   */
  leavingAfterPhotos: { how: Leaving; problems: string[] | null } | null;
  /** The window goes to the tray for the first time. */
  explainTray: boolean;
  /** The window is hidden, so nobody can read a message now. */
  isInTray: boolean;
  /** A file is being exported or imported, or the user is choosing one. */
  isTransferring: boolean;
  transferResult: TransferResult | null;
  pendingImport: PendingImport | null;
  /** Why the import that the user has asked for did not happen, and the message of the system. */
  importProblem: { text: string; detail: string } | null;
}

export const initialState: AppState = {
  board: emptyBoard,
  past: [],
  future: [],
  toast: null,
  selection: new Set(),
  editing: null,
  largePhoto: null,
  pictureRound: 0,
  movedGroups: [],
  returnedGroups: [],
  phase: { status: "loading" },
  settings: { look: null, closeToTray: true, trayExplained: false },
  hasTray: false,
  notice: null,
  saveStatus: { kind: "saved", backupProblem: null },
  askBeforeClosing: null,
  leavingAfterPhotos: null,
  explainTray: false,
  isInTray: false,
  isTransferring: false,
  transferResult: null,
  pendingImport: null,
  importProblem: null,
};

export const useApp = create<AppState>()(() => initialState);

const get = useApp.getState;
const set = useApp.setState;

const MAX_STEPS = 200;
/** Changes of one kind, such as typing in a note, are one step until there is a pause this long. */
const STEP_PAUSE_MS = 2000;
let lastChange = { kind: "", at: 0 };

interface CommitOptions {
  /** Shown to the user as "Undo: ...". */
  action: string;
  /** Joins the change with the step before it when that has the same kind. */
  joinAs?: string;
  /** Joins them however long the pause is, as while the mouse button is held. */
  untilDone?: boolean;
  /** The groups that the user drags, or that may have to move to have room. */
  groups?: (next: Board) => Iterable<string>;
}

/** The only way for a user action to change the board. It makes the step for undo. */
function commit(
  { action, joinAs = "", untilDone = false, groups = () => [] }: CommitOptions,
  change: (board: Board) => Board,
): boolean {
  const { board, past } = get();
  const next = change(board);
  if (next === board) return false;

  const now = Date.now();
  const isPaused = !untilDone && now - lastChange.at >= STEP_PAUSE_MS;
  const joins = joinAs !== "" && lastChange.kind === joinAs && !isPaused;
  lastChange = { kind: joinAs, at: now };
  const moved = findMoved(board, next, groups(next));
  const last = past.at(-1);
  const steps =
    joins && last
      ? [...past.slice(0, -1), { ...last, groups: [...new Set([...last.groups, ...moved])] }]
      : [...past, { board, action, groups: moved }].slice(-MAX_STEPS);
  set({
    board: next,
    past: steps,
    future: [],
    toast: null,
    ...withoutMissing(next),
  });
  return true;
}

/** Those of the groups in which something is at another place than before. */
function findMoved(before: Board, after: Board, groupIds: Iterable<string>): string[] {
  const groups = new Set(groupIds);
  const moved = new Set<string>();
  if (groups.size === 0) return [];
  for (const { id, groupId } of cardsOf(before)) {
    if (!groupId || !groups.has(groupId) || moved.has(groupId) || !after.groups[groupId]) continue;
    const [from, to] = [itemOf(before, id)!, itemOf(after, id)];
    if (to && (from.x !== to.x || from.y !== to.y)) moved.add(groupId);
  }
  return [...moved];
}

export function undo(): void {
  travel("past", "future");
}

export function redo(): void {
  travel("future", "past");
}

function travel(from: "past" | "future", to: "past" | "future"): void {
  const state = get();
  const step = state[from].at(-1);
  if (!step) return;
  lastChange = { kind: "", at: 0 };
  const board = dropExpired(step.board, Date.now());
  const returnedGroups = findMoved(state.board, board, step.groups);
  set({
    board,
    ...(returnedGroups.length > 0 && { returnedGroups }),
    [from]: state[from].slice(0, -1),
    [to]: [...state[to], { ...step, board: state.board }],
    toast: null,
    ...withoutMissing(board),
  });
}

/** Not a user action, so there is no step for it. */
export function expireDeleted(): void {
  const { board } = get();
  const next = dropExpired(board, Date.now());
  if (next !== board) set({ board: next });
}

export function hideToast(): void {
  set({ toast: null });
}

/** Whether a note, photo or group with this id can be seen, and so selected or edited. */
function isOnCanvas(board: Board, id: string): boolean {
  return itemOf(board, id) ? !hiddenIn(board, id) : Boolean(board.groups[id]);
}

/** The arrows that are drawn on their own. One of several in the same line cannot be selected. */
function singleArrows(board: Board): Set<string> {
  const bundles = [...bundleArrows(board).values()];
  return new Set(bundles.flatMap(({ arrows }) => (arrows.length === 1 ? [arrows[0]!.id] : [])));
}

/** Drops things from the selection and the editor that are no longer on the canvas. */
function withoutMissing(board: Board): Partial<AppState> {
  const { selection, editing } = get();
  const singles = selectedArrowIds({ board, selection }).length > 0 && singleArrows(board);
  const kept = [...selection].filter((id) => isOnCanvas(board, id) || (singles && singles.has(id)));
  return {
    selection: kept.length === selection.size ? selection : new Set(kept),
    editing: editing && isOnCanvas(board, editing.id) ? editing : null,
  };
}

export function select(ids: Iterable<string>): void {
  const selection = new Set(ids);
  const { editing } = get();
  set({ selection, editing: editing && selection.has(editing.id) ? editing : null });
}

/** Opens a note for writing, or the title of a photo or the name of a group. */
/** `at` is where a double click was, in the window. */
export function startEditing(id: string, field?: EditField, at?: Point): void {
  const { board } = get();
  if (!isOnCanvas(board, id)) return;
  const isGroup = Boolean(board.groups[id]);
  set({
    selection: new Set([id]),
    editing: { id, field: isGroup ? "name" : (field ?? "title"), ...(at && { at }) },
  });
}

/** Selects all notes and photos. Hidden ones are represented by their collapsed group. */
export function selectAll(): void {
  const { board } = get();
  const collapsed = Object.values(board.groups).filter((group) => group.collapsed);
  select([
    ...[...Object.keys(board.notes), ...Object.keys(board.photos)].filter((id) =>
      isOnCanvas(board, id),
    ),
    ...collapsed.map((group) => group.id),
  ]);
}

export function stopEditing(): void {
  if (get().editing) set({ editing: null });
}

/**
 * Adds an empty note whose middle is at `center` and opens it for writing.
 * Inside the frame of a group it becomes a part of the group.
 */
export function addNote(center: Point, options: { avoidOthers?: boolean } = {}): string {
  const id = crypto.randomUUID();
  const wanted = {
    x: Math.round(center.x - NOTE_WIDTH / 2),
    y: Math.round(center.y - NOTE_HEIGHT / 2),
  };
  const at = options.avoidOthers
    ? findFreeSpot(
        { width: NOTE_WIDTH, height: NOTE_HEIGHT },
        wanted,
        takenRects(get().board),
      )
    : wanted;
  commit({ action: "new note" }, (board) => {
    const middle = centerOf(noteRect(at));
    const group = groupAt(board, groupFrames(board), middle);
    const groupId = group && !group.collapsed ? group.id : null;
    return putNote(board, { ...createNote(id, at, Date.now()), groupId });
  });
  startEditing(id);
  return id;
}

export interface PlaceOptions {
  /** In a free place, however far that is. */
  avoidOthers?: boolean;
  /** Only away from where one photo would hide another one. */
  offOthers?: boolean;
}

/**
 * Adds photos as one step and selects them, or the collapsed group that hides them. The middle
 * of the first one is at `center`. There it sticks to a note or becomes a part of a group. The
 * others lie beside it: in the same group, or else in free places. With `offOthers` the first
 * one makes way for a photo that it would hide, as after a paste of a copy.
 */
export function addPhotos(
  pictures: Picture[],
  center: Point,
  options: PlaceOptions = {},
): string[] {
  const now = Date.now();
  const start = get().board;
  const ids: string[] = [];
  let joined: Group | undefined;
  const action = pictures.length === 1 ? "add photo" : "add photos";
  commit({ action, groups: () => (joined ? [joined.id] : []) }, (before) => {
    let next = before;
    for (const picture of pictures) {
      const id = crypto.randomUUID();
      const photo = createPhoto(id, { x: 0, y: 0 }, picture, now);
      const size = photoSize(photo);
      const wanted = {
        x: Math.round(center.x - size.width / 2),
        y: Math.round(center.y - size.height / 2),
      };
      const isFirst = ids.length === 0;
      let at = isFirst && !options.avoidOthers ? wanted : findFreeSpot(size, wanted, takenRects(next));
      if (isFirst && options.offOthers) {
        at = rectOf(offOthers(next, putPhoto(emptyBoard, { ...photo, ...at })), id)!;
      }
      const middle = centerOf({ ...at, ...size });
      const note = isFirst && !options.avoidOthers ? noteAt(next, options.offOthers ? middle : center) : undefined;
      if (isFirst && !note) {
        const frames = groupFrames(next);
        joined = groupAt(next, frames, middle) ?? (options.offOthers ? groupAt(next, frames, center) : undefined);
      }
      next = putPhoto(next, { ...photo, x: at.x, y: at.y });
      if (note) next = stick(next, id, note);
      else if (joined && isFirst) next = dropIntoGroup(next, joined.id, [id]);
      else if (joined) next = addToGroup(next, joined.id, [id]);
      ids.push(id);
    }
    return next;
  });
  if (options.offOthers && joined) followGroups(start, [joined.id]);
  const { board } = get();
  select(ids.map((id) => hiddenIn(board, id)?.id ?? id));
  return ids;
}

/**
 * Adds the notes and photos of a copy with their middle at `center`, or close to it when they
 * would hide something or be hidden there, and selects them, or the collapsed groups that hide
 * them. They are put down as after a drag, see `drop`. What had to go from a group at `center`
 * to a place in no group is still in that one. Gives the ids, without those of the photos on
 * the notes.
 */
export function paste(copy: Board, center: Point): string[] {
  const before = get().board;
  const wanted = asNew(copy, center, Date.now());
  const arrivals = offOthers(before, wanted);
  // The photos on the new notes stay on them, wherever they end.
  const placesIn = (from: Board) => new Map(cardsOf(from).map(({ id }) => [id, itemOf(from, id)!]));
  const positions = placesIn(arrivals);
  let under = new Map<string, string>();
  const joining = new Map<string, string[]>();
  commit({ action: "paste", groups: () => joining.keys() }, (board) => {
    let next: Board = {
      ...board,
      notes: { ...board.notes, ...arrivals.notes },
      photos: { ...board.photos, ...arrivals.photos },
      arrows: { ...board.arrows, ...arrivals.arrows },
    };
    under = findNotesUnder(next, positions);
    // The later ones win: the group at `center` counts only for what ends in no other one.
    const targets = new Map([
      ...findDropTargets(next, placesIn(wanted), under),
      ...findDropTargets(next, positions, under),
    ]);
    for (const [id, groupId] of targets) {
      joining.set(groupId, [...(joining.get(groupId) ?? []), id]);
    }
    for (const [id, noteId] of under) next = stick(next, id, noteId);
    for (const [groupId, ids] of joining) next = dropIntoGroup(next, groupId, ids);
    return next;
  });
  followGroups(before, [...joining.keys()]);
  const { board } = get();
  const added = [...Object.keys(arrivals.notes), ...Object.keys(arrivals.photos)];
  select(added.map((id) => hiddenIn(board, id)?.id ?? id));
  const texts = [];
  if (under.size > 0) {
    const titles = [...new Set(under.values())].map((id) => noteTitle(before.notes[id]!));
    texts.push(`Sticks to ${titles.join(", ")}`);
  }
  if (joining.size > 0) {
    texts.push(`Added to ${[...joining.keys()].map((id) => groupName(before.groups[id]!)).join(", ")}`);
  }
  if (texts.length > 0) set({ toast: { text: texts.join(". "), canUndo: true } });
  return [...positions.keys()];
}

/** The note at a place on the canvas, the upper one of several. */
function noteAt(board: Board, point: Point): string | undefined {
  return Object.values(board.notes)
    .filter((note) => !hiddenIn(board, note.id) && contains(noteRect(note), point))
    .at(-1)?.id;
}

export function writePhotoTitle(id: string, title: string): void {
  commit({ action: "edit title", joinAs: `edit ${id}` }, (board) => changePhoto(board, id, { title }));
}

/** Changes the size of a photo while the mouse pulls at its corner. `pull` is one step for undo. */
export function resizePhoto(id: string, width: number, pull: string): void {
  commit({ action: "resize photo", joinAs: pull, untilDone: true }, (board) =>
    changePhoto(board, id, { width }),
  );
}

/** The corner was let go. */
export function endResize(id: string, pull: string): void {
  commit({ action: "resize photo", joinAs: pull, untilDone: true }, (board) => loosen(board, [id]));
}

/** Lets go of photos that no longer touch the note that they stick to. */
function loosen(board: Board, ids: Iterable<string>): Board {
  let next = board;
  for (const id of ids) {
    const noteId = next.photos[id]?.noteId;
    if (noteId && !overlaps(rectOf(next, id)!, rectOf(next, noteId)!)) next = stick(next, id, null);
  }
  return next;
}

export function showLarge(id: string | null): void {
  set({ largePhoto: id });
}

export function picturesArrived(): void {
  set((state) => ({ pictureRound: state.pictureRound + 1 }));
}

export function writeNote(id: string, text: Partial<NoteText>): void {
  commit({ action: "edit note", joinAs: `edit ${id}` }, (board) =>
    editNote(board, id, text, Date.now()),
  );
}

/** Ticks or unticks the checklist item whose box is at this place in the text. Each click is a step. */
export function tick(id: string, box: number): void {
  commit({ action: "tick item" }, (board) =>
    editNote(board, id, { body: toggleBox(board.notes[id]?.body ?? "", box) }, Date.now()),
  );
}

const noGroups: ReadonlySet<string> = new Set();

/** Moves notes and photos with the arrow keys. `groups` are the ones that move as a whole. */
export function nudge(
  positions: ReadonlyMap<string, Point>,
  groups: ReadonlySet<string> = noGroups,
): void {
  commit({ action: "move", joinAs: "arrow keys", groups: () => groups }, (board) => {
    const next = moveWithDeleted(board, positions);
    return next === board ? board : loosen(next, positions.keys());
  });
}

/** Puts things at places. What was deleted from a group comes along when all that is left in it moves by one way. */
function moveWithDeleted(board: Board, positions: ReadonlyMap<string, Point>): Board {
  const next = moveItems(board, positions);
  if (next === board) return next;
  const ways = new Map<string, Point | null>();
  for (const { id, groupId } of cardsOf(board)) {
    if (!groupId) continue;
    const [from, to] = [itemOf(board, id)!, itemOf(next, id)!];
    const way = { x: to.x - from.x, y: to.y - from.y };
    const known = ways.get(groupId);
    // Places are whole numbers, so one can be rounded up and the other one down.
    const isSame = !known || (Math.abs(way.x - known.x) <= 1 && Math.abs(way.y - known.y) <= 1);
    if (known === undefined) ways.set(groupId, way);
    else if (!isSame) ways.set(groupId, null);
  }
  const whole = [...ways].filter((entry): entry is [string, Point] => Boolean(entry[1]?.x || entry[1]?.y));
  return whole.length > 0 ? moveDeleted(next, new Map(whole)) : next;
}

/**
 * Puts notes and photos down after a drag. A photo that ends on a note sticks to it. What
 * is in no group and ends inside one becomes a part of it; what is in a group stays in it,
 * wherever it ends. `groups` are the ones that were dragged as a whole.
 */
export function drop(
  positions: ReadonlyMap<string, Point>,
  groups: ReadonlySet<string> = noGroups,
): void {
  const joined: Group[] = [];
  const before = get().board;
  const under = findNotesUnder(before, positions, groups);
  const changed = commit({ action: "move", groups: () => [...groups, ...joined.map(({ id }) => id)] }, (board) => {
    let next = moveWithDeleted(board, positions);
    for (const id of positions.keys()) {
      if (goesAlong(board, id, positions, groups)) continue;
      next = stick(next, id, under.get(id) ?? null);
    }
    const dropped = new Map<string, string[]>();
    for (const [id, groupId] of findDropTargets(board, positions, under)) {
      dropped.set(groupId, [...(dropped.get(groupId) ?? []), id]);
    }
    for (const [groupId, ids] of dropped) {
      next = dropIntoGroup(next, groupId, ids);
      joined.push(next.groups[groupId]!);
    }
    // The last photo of a group may stick to a note outside of it now.
    return withoutEmptyGroups(next);
  });
  if (!changed) return;
  followGroups(before, joined.map((group) => group.id));
  const texts = [];
  const notes = new Set([...under].filter(([id, noteId]) => before.photos[id]!.noteId !== noteId).map(([, id]) => id));
  if (notes.size > 0) {
    texts.push(`Sticks to ${[...notes].map((id) => noteTitle(before.notes[id]!)).join(", ")}`);
  }
  if (joined.length > 0) texts.push(`Added to ${[...new Set(joined.map(groupName))].join(", ")}`);
  if (texts.length > 0) set({ toast: { text: texts.join(". "), canUndo: true } });
}

/**
 * Whether this is a photo whose note or group is on the move as well. Then it stays with it,
 * wherever the two end.
 */
function goesAlong(
  board: Board,
  id: string,
  positions: ReadonlyMap<string, Point>,
  groups: ReadonlySet<string>,
): boolean {
  const photo = board.photos[id];
  if (!photo) return false;
  return photo.noteId ? positions.has(photo.noteId) : groups.has(photo.groupId ?? "");
}

/** A photo sticks to a note when at least this part of the smaller of the two is covered. */
const STICKS_FROM = 0.2;

/**
 * For photos on the move: the note that each of them would stick to if it was dropped now.
 * Of several notes it is the one with the most of the photo on it. A note that moves
 * along does not count: the two were simply dragged together. Neither does a photo whose
 * whole group moves.
 */
export function findNotesUnder(
  board: Board,
  positions: ReadonlyMap<string, Point>,
  groups: ReadonlySet<string> = noGroups,
): Map<string, string> {
  const found = new Map<string, string>();
  const photos = [...positions].filter(
    ([id]) => board.photos[id] && !goesAlong(board, id, positions, groups),
  );
  if (photos.length === 0) return found;
  const notes = Object.values(board.notes).filter(
    ({ id }) => !positions.has(id) && !hiddenIn(board, id),
  );
  for (const [id, position] of photos) {
    const rect = { ...position, ...photoSize(board.photos[id]!) };
    let most = STICKS_FROM * Math.min(rect.width * rect.height, NOTE_WIDTH * NOTE_HEIGHT);
    for (const note of notes) {
      const covered = overlapOf(rect, noteRect(note));
      if (covered < most) continue;
      most = covered;
      found.set(id, note.id);
    }
  }
  return found;
}

/**
 * For notes and photos on the move: which of them would join which group if they were
 * dropped now. `under` has the photos that stick to a note instead.
 */
export function findDropTargets(
  board: Board,
  positions: ReadonlyMap<string, Point>,
  under: ReadonlyMap<string, string> = findNotesUnder(board, positions),
): Map<string, string> {
  const targets = new Map<string, string>();
  // A photo that is pulled off a note is in no group any more.
  const isPulled = (id: string) => Boolean(board.photos[id]?.noteId);
  const isLoose = (id: string) => itemOf(board, id) && (isPulled(id) || !groupIdOf(board, id));
  const loose = [...positions].filter(
    ([id]) => isLoose(id) && !under.has(id) && !goesAlong(board, id, positions, noGroups),
  );
  if (loose.length === 0) return targets;
  // A group that moves along is not a target: its frame was simply dragged together with the note.
  const others = [...positions.keys()].filter((id) => !isPulled(id));
  const moving = new Set(others.map((id) => groupIdOf(board, id)));
  const pulled = new Map([...positions].filter(([id]) => isPulled(id)));
  const frames = groupFrames(board, pulled);
  for (const id of moving) if (id) frames.delete(id);
  for (const [id, position] of loose) {
    const { width, height } = rectOf(board, id)!;
    const group = groupAt(board, frames, centerOf({ ...position, width, height }));
    if (group) targets.set(id, group.id);
  }
  return targets;
}

export function deleteSelection(): void {
  const items = selectedItemIds(get());
  const groups = selectedGroupIds(get());
  const arrows = selectedArrowIds(get());
  const before = get().board;
  const changed = commit({ action: "delete" }, (board) =>
    deleteItems(deleteGroups(deleteArrows(board, arrows), groups), items, Date.now()),
  );
  if (!changed) return;
  const gone = (kind: "notes" | "photos") =>
    Object.keys(before[kind]).length - Object.keys(get().board[kind]).length;
  const [notes, photos] = [gone("notes"), gone("photos")];
  let text;
  if (notes + photos === 1) text = notes === 1 ? "Note deleted" : "Photo deleted";
  else if (notes + photos > 0) text = `${countItems(notes, photos, " and ")} deleted`;
  else if (groups.length > 0) text = `Group deleted, its ${nameContent(before, groups)} are still there`;
  else text = arrows.length === 1 ? "Arrow deleted" : `${arrows.length} arrows deleted`;
  set({ toast: { text, canUndo: true } });
}

/** Groups without photos are only spoken of with their notes. */
function nameContent(board: Board, groupIds: string[]): string {
  const hasPhotos = groupIds.some((id) => photosOf(board, id).length > 0);
  return hasPhotos ? "notes and photos" : "notes";
}

/**
 * Draws an arrow between two notes or photos and selects it. If there is one already, it
 * is selected instead, and moves to the given dots.
 */
export function connectNotes(
  from: string,
  to: string,
  sides: { from: Side | null; to: Side | null } = { from: null, to: null },
): void {
  if (from === to) return;
  const group = get().board.groups[to];
  if (group) {
    const what = photosOf(get().board, to).length > 0 ? "note or photo" : "note";
    const text = group.collapsed
      ? `Expand the group to connect with a ${what} in it`
      : `Drop the arrow on a ${what} in the group`;
    set({ toast: { text, canUndo: false } });
    return;
  }
  const existing = findArrow(get().board, from, to);
  if (existing) {
    const moved =
      (sides.from ?? sides.to) !== null &&
      commit({ action: "move arrow" }, (board) =>
        moveEnds(board, existing.id, { [from]: sides.from, [to]: sides.to }),
      );
    select([existing.id]);
    if (moved) return;
    const { photos } = get().board;
    const text = `These ${photos[from] || photos[to] ? "two" : "notes"} are already connected`;
    set({ toast: { text, canUndo: false } });
    return;
  }
  const id = crypto.randomUUID();
  if (commit({ action: "connect" }, (board) => connect(board, id, from, to, sides.from, sides.to))) {
    select([id]);
  }
}

export function toggleDirected(id: string): void {
  commit({ action: "change arrow" }, (board) =>
    setDirected(board, id, !board.arrows[id]?.directed),
  );
}

export function reverse(id: string): void {
  commit({ action: "reverse arrow" }, (board) => reverseArrow(board, id));
}

export function restore(id: string): void {
  const action = get().board.deletedPhotos[id] ? "restore photo" : "restore note";
  commit({ action }, (board) => expandFor(restoreItem(board, id), id));
  select([id]);
}

function expandFor(board: Board, id: string): Board {
  const groupId = groupIdOf(board, id);
  return groupId ? openGroup(board, groupId) : board;
}

/**
 * Puts the board of a file in the place of everything. `missing` has the names of the
 * photos whose files are not there.
 */
export function replaceBoard(imported: Board, missing: string[] = []): void {
  set({ editing: null, selection: new Set() });
  commit({ action: "import" }, () => dropExpired({ ...imported }, Date.now()));
  const { notes, photos } = get().board;
  const count = countItems(Object.keys(notes).length, Object.keys(photos).length, " and ");
  const text = `Your notes are replaced with ${count} from the file`;
  const lost = countLost(missing);
  set({ toast: { text: lost ? `${text}. ${lost}` : text, canUndo: true } });
}

/**
 * Adds what is in the board of a file and not here, and selects the added notes and photos.
 * Returns their ids.
 */
export function addImported(imported: Board, missing: string[] = []): string[] {
  const merge = addBoard(get().board, imported, () => crypto.randomUUID(), Date.now());
  const groups = (next: Board) => {
    const ids = merge.added.flatMap((id) => groupIdOf(next, id) ?? []);
    // One that had to make room for another one is there only until that is closed.
    return ids.filter((id) => !next.aside?.moved[id]);
  };
  const changed = commit({ action: "import", groups }, () => merge.board);
  if (merge.added.length > 0) select(merge.added);

  const photos = merge.added.filter((id) => merge.board.photos[id]).length;
  const added = countItems(merge.added.length - photos, photos, " and ");
  let text = `${added} added, ${merge.present} already there.`;
  if (merge.added.length === 0 && merge.arrows > 0) {
    text += ` ${merge.arrows === 1 ? "1 arrow" : `${merge.arrows} arrows`} added.`;
  }
  if (merge.deleted + merge.deletedPhotos > 0) {
    text += ` ${countItems(merge.deleted, merge.deletedPhotos, " and ")} added to Recently deleted.`;
  }
  set({ toast: { text: `${text} ${countLost(missing)}`.trim(), canUndo: changed } });
  return merge.added;
}

/** What the user has to know about photos on the canvas without a picture file. */
function countLost(missing: string[]): string {
  const lost = Object.values(get().board.photos).filter(({ file }) => missing.includes(file)).length;
  if (lost === 0) return "";
  return lost === 1
    ? "1 photo is an empty frame, because its picture file is missing."
    : `${lost} photos are empty frames, because their picture files are missing.`;
}

export function countNotes(count: number): string {
  return count === 1 ? "1 note" : `${count} notes`;
}

export function countPhotos(count: number): string {
  return count === 1 ? "1 photo" : `${count} photos`;
}

/** For example "2 notes, 1 photo". What there is none of is left out. */
export function countItems(notes: number, photos: number, joint = ", "): string {
  if (photos === 0) return countNotes(notes);
  return notes === 0 ? countPhotos(photos) : `${countNotes(notes)}${joint}${countPhotos(photos)}`;
}

export function groupSelection(): void {
  const items = cardIds(get().board, selectedItemIds(get()));
  if (items.length === 0) return;
  const { board } = get();
  const moved = items.filter((id) => groupIdOf(board, id));
  const id = crypto.randomUUID();
  commit({ action: "group" }, (board) => createGroup(board, id, "New group", items));
  startEditing(id);
  if (moved.length > 0) {
    const photos = moved.filter((id) => board.photos[id]).length;
    const text = `${countItems(moved.length - photos, photos, " and ")} left another group for this one`;
    set({ toast: { text, canUndo: true } });
  }
}

/** Returns the group, for the canvas to move there. */
export function groupTag(tag: string): string | null {
  const { groupId, added, elsewhere } = groupByTag(get().board, tag, crypto.randomUUID());
  const newId = groupId ?? "";
  if (added > 0) {
    commit({ action: `group "${tag}"`, groups: () => [newId] }, (board) =>
      openGroup(groupByTag(board, tag, newId).board, newId),
    );
  }
  if (groupId) select([groupId]);

  let text = added > 0 ? `Grouped ${countNotes(added)} tagged "${tag}".` : "Nothing to add.";
  if (elsewhere > 0) {
    text += ` ${countNotes(elsewhere)} ${elsewhere === 1 ? "stays" : "stay"} in another group.`;
  }
  set({ toast: { text, canUndo: added > 0 } });
  return groupId;
}

/** Selects a note or photo and makes sure that it can be seen. */
export function reveal(id: string): void {
  commit({ action: "expand group" }, (board) => expandFor(board, id));
  select([id]);
}

export function addSelectionToGroup(groupId: string): void {
  const before = get().board;
  const items = selectedItemIds(get());
  commit({ action: "add to group", groups: () => [groupId] }, (board) => addToGroup(board, groupId, items));
  followGroups(before, [groupId]);
}

/** Tells the canvas which of the groups had no room for what was added and moved. */
function followGroups(before: Board, groupIds: string[]): void {
  const { board } = get();
  const movedGroups = findMoved(before, board, groupIds);
  if (movedGroups.length > 0) set({ movedGroups });
}

export function removeSelectionFromGroup(): void {
  const items = selectedItemIds(get());
  commit({ action: "remove from group" }, (board) => removeFromGroup(board, items));
}

export function renameGroup(id: string, name: string): void {
  commit({ action: "rename group", joinAs: `name ${id}` }, (board) =>
    changeGroup(board, id, { name }),
  );
}

export function toggleCollapsed(id: string): void {
  const group = get().board.groups[id];
  if (!group) return;
  const collapsed = !group.collapsed;
  commit({ action: collapsed ? "collapse group" : "expand group" }, (board) =>
    collapsed ? closeGroup(board, id) : openGroup(board, id),
  );
  select([id]);
}

type Selected = Pick<AppState, "board" | "selection">;

/** The notes and photos, in the order in which they were selected. */
export function selectedItemIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => itemOf(board, id));
}

export function selectedGroupIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.groups[id]);
}

export function selectedArrowIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.arrows[id]);
}
