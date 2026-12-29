export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

export interface Note extends Point {
  id: string;
  title: string;
  body: string;
  tags: string[];
  /** Milliseconds since 1970, like every time in the board. */
  createdAt: number;
  updatedAt: number;
}

/** A note in the "Recently deleted" list. */
export interface DeletedNote {
  note: Note;
  deletedAt: number;
}

/**
 * Everything the user has made. A board is never changed in place: every
 * operation in board.ts returns a new one that shares the untouched parts.
 */
export interface Board {
  notes: Readonly<Record<string, Note>>;
  /** By the id of the note. A note is either here or in `notes`. */
  deleted: Readonly<Record<string, DeletedNote>>;
}

export const emptyBoard: Board = { notes: {}, deleted: {} };
