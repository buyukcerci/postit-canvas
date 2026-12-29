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
  /** A note is in one group at most. */
  groupId: string | null;
  /** Milliseconds since 1970, like every time in the board. */
  createdAt: number;
  updatedAt: number;
}

/** Notes that are moved, collapsed and expanded together. There is no group without notes. */
export interface Group {
  id: string;
  name: string;
  collapsed: boolean;
}

/** The four sides of a note. Each has a dot in its middle where arrows can start and end. */
export type Side = "top" | "right" | "bottom" | "left";

/** Connects two notes. At most one per pair of notes. */
export interface Arrow {
  id: string;
  from: string;
  to: string;
  /** Without a direction it is drawn as a plain line; `from` and `to` then only name the ends. */
  directed: boolean;
  /** Where the arrow is attached. Without a choice of the user, null, it takes the side that faces the other note. */
  fromSide: Side | null;
  toSide: Side | null;
}

/** A note in the "Recently deleted" list. */
export interface DeletedNote {
  note: Note;
  deletedAt: number;
  /** The arrows it had, to put them back together with the note. */
  arrows: Arrow[];
}

/**
 * Everything the user has made. A board is never changed in place: every
 * operation in board.ts returns a new one that shares the untouched parts.
 */
export interface Board {
  notes: Readonly<Record<string, Note>>;
  groups: Readonly<Record<string, Group>>;
  arrows: Readonly<Record<string, Arrow>>;
  /** By the id of the note. A note is either here or in `notes`. */
  deleted: Readonly<Record<string, DeletedNote>>;
}

export const emptyBoard: Board = { notes: {}, groups: {}, arrows: {}, deleted: {} };
