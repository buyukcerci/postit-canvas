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

/** A picture on the canvas in the frame of an instant photo. The picture itself is a file. */
export interface Photo extends Point {
  id: string;
  /** With the shape of the picture it gives the height, see photos.ts. */
  width: number;
  /** The name of the file in the folder with the photos. */
  file: string;
  /** The size of the picture as it is seen, after any turning that the file asks for. */
  pixelWidth: number;
  pixelHeight: number;
  title: string;
  /** Null for a photo on a note: it is always in the group of the note. */
  groupId: string | null;
  /** The note that it sticks to. Then its place is given from the upper left corner of the note. */
  noteId: string | null;
  createdAt: number;
}

/** Notes and photos that are moved, collapsed and expanded together. There is no empty group. */
export interface Group {
  id: string;
  name: string;
  collapsed: boolean;
}

/** The four sides of a note or photo. Each has a dot in its middle where arrows can start and end. */
export type Side = "top" | "right" | "bottom" | "left";

/** Connects two notes or photos. At most one per pair. */
export interface Arrow {
  id: string;
  from: string;
  to: string;
  /** Without a direction it is drawn as a plain line; `from` and `to` then only name the ends. */
  directed: boolean;
  /** Where the arrow is attached. Without a choice of the user, null, it takes the side that faces the other end. */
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

/** A photo in the "Recently deleted" list. */
export interface DeletedPhoto {
  photo: Photo;
  deletedAt: number;
  arrows: Arrow[];
  /** Where it was on the canvas, for the time when the note that it stuck to is gone. */
  place: Point;
  /** It was deleted together with its note and comes back with it. */
  withNote: boolean;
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
  photos: Readonly<Record<string, Photo>>;
  /** By the id of the photo. A photo is either here or in `photos`. */
  deletedPhotos: Readonly<Record<string, DeletedPhoto>>;
}

export const emptyBoard: Board = {
  notes: {},
  groups: {},
  arrows: {},
  deleted: {},
  photos: {},
  deletedPhotos: {},
};
