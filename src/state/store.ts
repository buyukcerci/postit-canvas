import { create } from "zustand";
import {
  connect,
  createNote,
  deleteArrows,
  deleteNotes,
  dropExpired,
  editNote,
  findArrow,
  moveEnds,
  moveNotes,
  putNote,
  restoreNote,
  reverseArrow,
  setDirected,
  type NoteText,
} from "../board/board";
import { centerOf, findFreeSpot, NOTE_HEIGHT, NOTE_WIDTH, noteRect } from "../board/geometry";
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
  notesOf,
  removeFromGroup,
  takenRects,
} from "../board/groups";
import { toggleBox } from "../board/markup";
import { addBoard } from "../board/merge";
import { emptyBoard, type Board, type Group, type Point, type Side } from "../board/types";
import type { SaveStatus } from "../storage/autosave";
import type { Loaded, Notice, Settings } from "../storage/backend";

export type EditField = "title" | "body" | "tags" | "name";

/** A board to go back to, and what was done after it. */
interface Step {
  board: Board;
  action: string;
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
  editing: { id: string; field: EditField } | null;
  /** The groups that moved last because they had no room for added notes. They should be in view. */
  movedGroups: readonly string[];
  /** The canvas is usable only in "ready". */
  phase: { status: "loading" } | { status: "ready" } | Exclude<Loaded, { status: "ready" }>;
  settings: Settings;
  /** Without a tray icon nothing could bring a hidden window back. */
  hasTray: boolean;
  notice: Notice | null;
  saveStatus: SaveStatus;
  /** What the user wanted to do when the last changes could not be saved. */
  askBeforeClosing: Leaving | null;
  /** The window goes to the tray for the first time. */
  explainTray: boolean;
  /** A file is being exported or imported, or the user is choosing one. */
  isTransferring: boolean;
  transferResult: TransferResult | null;
  pendingImport: PendingImport | null;
  /** Why the import that the user has asked for did not happen. */
  importProblem: string | null;
}

export const initialState: AppState = {
  board: emptyBoard,
  past: [],
  future: [],
  toast: null,
  selection: new Set(),
  editing: null,
  movedGroups: [],
  phase: { status: "loading" },
  settings: { look: null, closeToTray: true, trayExplained: false },
  hasTray: false,
  notice: null,
  saveStatus: { kind: "saved", backupProblem: null },
  askBeforeClosing: null,
  explainTray: false,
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
}

/** The only way for a user action to change the board. It makes the step for undo. */
function commit({ action, joinAs = "" }: CommitOptions, change: (board: Board) => Board): boolean {
  const { board, past } = get();
  const next = change(board);
  if (next === board) return false;

  const now = Date.now();
  const joins =
    joinAs !== "" && lastChange.kind === joinAs && now - lastChange.at < STEP_PAUSE_MS;
  lastChange = { kind: joinAs, at: now };
  set({
    board: next,
    past: joins ? past : [...past, { board, action }].slice(-MAX_STEPS),
    future: [],
    toast: null,
    ...withoutMissing(next),
  });
  return true;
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
  set({
    board,
    [from]: state[from].slice(0, -1),
    [to]: [...state[to], { board: state.board, action: step.action }],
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

/** Whether a note or group with this id can be seen, and so selected or edited. */
function isOnCanvas(board: Board, id: string): boolean {
  const note = board.notes[id];
  return note ? !hiddenIn(board, note) : Boolean(board.groups[id]);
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

/** Opens a note for writing, or the name of a group. */
export function startEditing(id: string, field?: EditField): void {
  const { board } = get();
  if (!isOnCanvas(board, id)) return;
  const isGroup = Boolean(board.groups[id]);
  set({
    selection: new Set([id]),
    editing: { id, field: isGroup ? "name" : (field ?? "title") },
  });
}

/** Selects all notes. Hidden ones are represented by their collapsed group. */
export function selectAll(): void {
  const { board } = get();
  const collapsed = Object.values(board.groups).filter((group) => group.collapsed);
  select([
    ...Object.keys(board.notes).filter((id) => isOnCanvas(board, id)),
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

/** Moves notes with the arrow keys. */
export function nudge(positions: ReadonlyMap<string, Point>): void {
  commit({ action: "move", joinAs: "arrow keys" }, (board) => moveNotes(board, positions));
}

/**
 * Puts notes down after a drag. A note without a group that ends inside a group
 * becomes a part of it; a note that is in a group stays in it, wherever it ends.
 */
export function drop(positions: ReadonlyMap<string, Point>): void {
  const joined: Group[] = [];
  const before = get().board;
  const changed = commit({ action: "move" }, (board) => {
    let next = moveNotes(board, positions);
    const dropped = new Map<string, string[]>();
    for (const [noteId, groupId] of findDropTargets(board, positions)) {
      dropped.set(groupId, [...(dropped.get(groupId) ?? []), noteId]);
    }
    for (const [groupId, noteIds] of dropped) {
      next = dropIntoGroup(next, groupId, noteIds);
      joined.push(next.groups[groupId]!);
    }
    return next;
  });
  followGroups(before, joined.map((group) => group.id));
  if (changed && joined.length > 0) {
    const names = [...new Set(joined.map(groupName))].join(", ");
    set({ toast: { text: `Added to ${names}`, canUndo: true } });
  }
}

/** For notes on the move: which of them would join which group if they were dropped now. */
export function findDropTargets(
  board: Board,
  positions: ReadonlyMap<string, Point>,
): Map<string, string> {
  const targets = new Map<string, string>();
  const loose = [...positions].filter(([id]) => board.notes[id]?.groupId === null);
  if (loose.length === 0) return targets;
  // A group that moves along is not a target: its frame was simply dragged together with the note.
  const moving = new Set([...positions.keys()].map((id) => board.notes[id]?.groupId));
  const frames = groupFrames(board);
  for (const id of moving) if (id) frames.delete(id);
  for (const [id, position] of loose) {
    const group = groupAt(board, frames, centerOf(noteRect(position)));
    if (group) targets.set(id, group.id);
  }
  return targets;
}

export function deleteSelection(): void {
  const notes = selectedNoteIds(get());
  const groups = selectedGroupIds(get());
  const arrows = selectedArrowIds(get());
  const changed = commit({ action: "delete" }, (board) =>
    deleteNotes(deleteGroups(deleteArrows(board, arrows), groups), notes, Date.now()),
  );
  if (!changed) return;
  let text;
  if (notes.length > 0) text = notes.length === 1 ? "Note deleted" : `${countNotes(notes.length)} deleted`;
  else if (groups.length > 0) text = "Group deleted, its notes are still there";
  else text = arrows.length === 1 ? "Arrow deleted" : `${arrows.length} arrows deleted`;
  set({ toast: { text, canUndo: true } });
}

/**
 * Draws an arrow between two notes and selects it. If there is one already, it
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
    const text = group.collapsed
      ? "Expand the group to connect with a note in it"
      : "Drop the arrow on a note in the group";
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
    set({ toast: { text: "These notes are already connected", canUndo: false } });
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
  commit({ action: "restore note" }, (board) => expandFor(restoreNote(board, id), id));
  select([id]);
}

function expandFor(board: Board, noteId: string): Board {
  const groupId = board.notes[noteId]?.groupId;
  return groupId ? changeGroup(board, groupId, { collapsed: false }) : board;
}

/** Puts the board of a file in the place of everything. */
export function replaceBoard(imported: Board): void {
  set({ editing: null, selection: new Set() });
  commit({ action: "import" }, () => dropExpired({ ...imported }, Date.now()));
  const text = `Your notes are replaced with ${countNotes(Object.keys(imported.notes).length)} from the file`;
  set({ toast: { text, canUndo: true } });
}

/** Adds what is in the board of a file and not here, and selects the added notes. Returns their ids. */
export function addImported(imported: Board): string[] {
  const merge = addBoard(get().board, imported, () => crypto.randomUUID(), Date.now());
  const changed = commit({ action: "import" }, () => merge.board);
  if (merge.added.length > 0) select(merge.added);

  let text = `${countNotes(merge.added.length)} added, ${merge.present} already there.`;
  if (merge.added.length === 0 && merge.arrows > 0) {
    text += ` ${merge.arrows === 1 ? "1 arrow" : `${merge.arrows} arrows`} added.`;
  }
  if (merge.deleted > 0) text += ` ${countNotes(merge.deleted)} added to Recently deleted.`;
  set({ toast: { text, canUndo: changed } });
  return merge.added;
}

export function countNotes(count: number): string {
  return count === 1 ? "1 note" : `${count} notes`;
}

export function groupSelection(): void {
  const notes = selectedNoteIds(get());
  if (notes.length === 0) return;
  const moved = notes.filter((id) => get().board.notes[id]!.groupId).length;
  const id = crypto.randomUUID();
  commit({ action: "group" }, (board) => createGroup(board, id, "New group", notes));
  startEditing(id);
  if (moved > 0) {
    const text = `${countNotes(moved)} left another group for this one`;
    set({ toast: { text, canUndo: true } });
  }
}

/** Returns the group, for the canvas to move there. */
export function groupTag(tag: string): string | null {
  const { groupId, added, elsewhere } = groupByTag(get().board, tag, crypto.randomUUID());
  const newId = groupId ?? "";
  if (added > 0) {
    commit({ action: `group "${tag}"` }, (board) =>
      changeGroup(groupByTag(board, tag, newId).board, newId, { collapsed: false }),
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

/** Selects a note and makes sure that it can be seen. */
export function reveal(id: string): void {
  commit({ action: "expand group" }, (board) => expandFor(board, id));
  select([id]);
}

export function addSelectionToGroup(groupId: string): void {
  const before = get().board;
  const notes = selectedNoteIds(get());
  commit({ action: "add to group" }, (board) => addToGroup(board, groupId, notes));
  followGroups(before, [groupId]);
}

/** Tells the canvas which of the groups had no room for added notes and moved. */
function followGroups(before: Board, groupIds: string[]): void {
  const { board } = get();
  const movedGroups = groupIds.filter((id) =>
    notesOf(before, id).some(({ id, x, y }) => board.notes[id]!.x !== x || board.notes[id]!.y !== y),
  );
  if (movedGroups.length > 0) set({ movedGroups });
}

export function removeSelectionFromGroup(): void {
  const notes = selectedNoteIds(get());
  commit({ action: "remove from group" }, (board) => removeFromGroup(board, notes));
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
    changeGroup(board, id, { collapsed }),
  );
  select([id]);
}

type Selected = Pick<AppState, "board" | "selection">;

/** In the order in which they were selected. */
export function selectedNoteIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.notes[id]);
}

export function selectedGroupIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.groups[id]);
}

export function selectedArrowIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.arrows[id]);
}
