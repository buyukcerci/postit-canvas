import { create } from "zustand";
import {
  createNote,
  deleteNotes,
  editNote,
  moveNotes,
  putNote,
  type NoteText,
} from "../board/board";
import { findFreeSpot, NOTE_HEIGHT, NOTE_WIDTH, noteRect } from "../board/geometry";
import { emptyBoard, type Board, type Point } from "../board/types";
import type { SaveStatus } from "../storage/autosave";
import type { Loaded, Notice } from "../storage/backend";

export type EditField = "title" | "body" | "tags";

export interface AppState {
  board: Board;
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

/** The only way to change the board. */
function commit(change: (board: Board) => Board): boolean {
  const { board } = get();
  const next = change(board);
  if (next === board) return false;
  set({ board: next, ...withoutMissing(next) });
  return true;
}

/** Drops things from the selection and the editor that are no longer on the board. */
function withoutMissing(board: Board): Partial<AppState> {
  const { selection, editing } = get();
  const kept = [...selection].filter((id) => board.notes[id]);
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
  commit((board) => putNote(board, createNote(id, at, Date.now())));
  startEditing(id);
  return id;
}

export function writeNote(id: string, text: Partial<NoteText>): void {
  commit((board) => editNote(board, id, text, Date.now()));
}

export function moveTo(positions: ReadonlyMap<string, Point>): void {
  commit((board) => moveNotes(board, positions));
}

export function deleteSelection(): void {
  const { selection } = get();
  commit((board) => deleteNotes(board, selection));
}

export function selectedNoteIds(state: Pick<AppState, "board" | "selection">): string[] {
  return [...state.selection].filter((id) => state.board.notes[id]);
}
