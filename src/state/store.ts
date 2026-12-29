import { create } from "zustand";
import {
  connect,
  createNote,
  deleteArrows,
  deleteNotes,
  dropExpired,
  editNote,
  findArrow,
  moveNotes,
  putNote,
  restoreNote,
  reverseArrow,
  setDirected,
  type NoteText,
} from "../board/board";
import { findFreeSpot, NOTE_HEIGHT, NOTE_WIDTH, noteRect } from "../board/geometry";
import { emptyBoard, type Board, type Point } from "../board/types";
import type { SaveStatus } from "../storage/autosave";
import type { Loaded, Notice } from "../storage/backend";

export type EditField = "title" | "body" | "tags";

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
  /** The canvas is usable only in "ready". */
  phase: { status: "loading" } | { status: "ready" } | Exclude<Loaded, { status: "ready" }>;
  notice: Notice | null;
  saveStatus: SaveStatus;
  /** The window should close, but the last changes could not be saved. */
  askBeforeClosing: boolean;
}

export const initialState: AppState = {
  board: emptyBoard,
  past: [],
  future: [],
  toast: null,
  selection: new Set(),
  editing: null,
  phase: { status: "loading" },
  notice: null,
  saveStatus: { kind: "saved", backupProblem: null },
  askBeforeClosing: false,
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

/** Drops things from the selection and the editor that are no longer on the board. */
function withoutMissing(board: Board): Partial<AppState> {
  const { selection, editing } = get();
  const kept = [...selection].filter((id) => board.notes[id] || board.arrows[id]);
  return {
    selection: kept.length === selection.size ? selection : new Set(kept),
    editing: editing && board.notes[editing.id] ? editing : null,
  };
}

export function select(ids: Iterable<string>): void {
  const selection = new Set(ids);
  const { editing } = get();
  set({ selection, editing: editing && selection.has(editing.id) ? editing : null });
}

export function startEditing(id: string, field: EditField = "title"): void {
  if (!get().board.notes[id]) return;
  set({ selection: new Set([id]), editing: { id, field } });
}

export function stopEditing(): void {
  if (get().editing) set({ editing: null });
}

/** Adds an empty note whose middle is at `center` and opens it for writing. */
export function addNote(center: Point, options: { avoidOthers?: boolean } = {}): string {
  const id = crypto.randomUUID();
  const wanted = { x: center.x - NOTE_WIDTH / 2, y: center.y - NOTE_HEIGHT / 2 };
  const at = options.avoidOthers
    ? findFreeSpot(
        { width: NOTE_WIDTH, height: NOTE_HEIGHT },
        wanted,
        Object.values(get().board.notes).map(noteRect),
      )
    : wanted;
  commit({ action: "new note" }, (board) => putNote(board, createNote(id, at, Date.now())));
  startEditing(id);
  return id;
}

export function writeNote(id: string, text: Partial<NoteText>): void {
  commit({ action: "edit note", joinAs: `edit ${id}` }, (board) =>
    editNote(board, id, text, Date.now()),
  );
}

export function moveTo(positions: ReadonlyMap<string, Point>, by: "mouse" | "keyboard"): void {
  const joinAs = by === "keyboard" ? "arrow keys" : undefined;
  commit({ action: "move", joinAs }, (board) => moveNotes(board, positions));
}

export function deleteSelection(): void {
  const notes = selectedNoteIds(get());
  const arrows = selectedArrowIds(get());
  const changed = commit({ action: "delete" }, (board) =>
    deleteNotes(deleteArrows(board, arrows), notes, Date.now()),
  );
  if (!changed) return;
  const [count, one, many] =
    notes.length > 0 ? [notes.length, "Note", "notes"] : [arrows.length, "Arrow", "arrows"];
  set({ toast: { text: count === 1 ? `${one} deleted` : `${count} ${many} deleted`, canUndo: true } });
}

/** Draws an arrow between two notes and selects it, or selects the one that is there. */
export function connectNotes(from: string, to: string): void {
  if (from === to) return;
  const existing = findArrow(get().board, from, to);
  if (existing) {
    select([existing.id]);
    set({ toast: { text: "These notes are already connected", canUndo: false } });
    return;
  }
  const id = crypto.randomUUID();
  if (commit({ action: "connect" }, (board) => connect(board, id, from, to))) select([id]);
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
  commit({ action: "restore note" }, (board) => restoreNote(board, id));
  select([id]);
}

type Selected = Pick<AppState, "board" | "selection">;

/** In the order in which they were selected. */
export function selectedNoteIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.notes[id]);
}

export function selectedArrowIds({ board, selection }: Selected): string[] {
  return [...selection].filter((id) => board.arrows[id]);
}
