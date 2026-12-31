import { act, fireEvent, render } from "@testing-library/react";
import { expect, test } from "vitest";
import { App } from "../App";
import { connect, createNote, putNote } from "../board/board";
import { changeGroup, createGroup } from "../board/groups";
import { createPhoto, photoSize, putPhoto, stick } from "../board/photos";
import { emptyBoard, type Board, type Side } from "../board/types";
import { startEditing, stopEditing, useApp } from "../state/store";
import { openBoard } from "../storage/session";
import { fakeBackend } from "../test/backend";
import { drag } from "../test/drag";
import { createArrowsOnTopBuilder } from "./arrowsOnTop";
import { createEdgeBuilder } from "./edges";
import { createNodeBuilder } from "./nodes";

const nodeOf = (id: string) => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!;

async function open(board: Board) {
  render(<App />);
  await act(() => openBoard(fakeBackend()));
  act(() => useApp.setState({ board }));
}

/** Note "a" at the left and "b" at the right, with an arrow to the left dot of "b" at 500, 200. */
function boardWith(photo: { x: number; y: number; noteId?: string | null }, toSide: Side = "left"): Board {
  let board = putNote(emptyBoard, createNote("a", { x: 0, y: 100 }, 1));
  board = putNote(board, createNote("b", { x: 500, y: 100 }, 1));
  board = connect(board, "arrow", "a", "b", "right", toSide);
  const { x, y, noteId = "b" } = photo;
  board = putPhoto(board, createPhoto("p", { x, y }, { file: "p.jpg", pixelWidth: 400, pixelHeight: 300 }, 1));
  return stick(board, "p", noteId);
}

/** The arrows that are drawn on the photo. */
function drawnOn(board: Board, selection: string[] = [], photo = "p"): string[] {
  const input = { board, selection: new Set(selection), editing: null, dragged: new Map() };
  const nodes = createArrowsOnTopBuilder()(createNodeBuilder()(input), createEdgeBuilder()(input));
  const node = nodes.find(({ id }) => id === photo)!;
  return (node.data.arrows ?? []).map(({ id }) => id);
}

/** Two notes with an arrow from the right dot of "a" to the left one of "b", or to other sides. */
function twoNotes(x: number, y: number, from: Side | null = "right", to: Side | null = "left"): Board {
  const board = putNote(putNote(emptyBoard, createNote("a", { x: 0, y: 0 }, 1)), createNote("b", { x, y }, 1));
  return connect(board, "arrow", "a", "b", from, to);
}

test.each<[string, Board, boolean]>([
  ["b covers the start", twoNotes(200, -50, "right", "right"), true],
  ["a covers the end", twoNotes(200, 50, "top", "left"), true],
  ["the dots lie on each other", twoNotes(240, 0), true],
  ["the line would run between the two edges", twoNotes(240, 90), true],
  ["they touch, and the arrow goes around", twoNotes(240, 0, null, null), false],
  ["they overlap away from the dots", twoNotes(200, 150, "top", "bottom"), false],
  // With space between them all is as it was, also where the head is longer than the space.
  ["there is little space between them", twoNotes(248, 0), false],
  ["there is space between them", twoNotes(500, 0), false],
])("an arrow is drawn on its two notes when %s: %#", (_, board, isDrawn) => {
  const arrows = isDrawn ? ["arrow"] : [];
  expect([drawnOn(board, [], "a"), drawnOn(board, [], "b")]).toEqual([arrows, arrows]);
});

test("other notes over the arrow cover it, and the card of a collapsed group has it drawn on it", () => {
  let board = putNote(twoNotes(200, -50, "right", "right"), createNote("c", { x: 210, y: -40 }, 1));
  expect(drawnOn(board, [], "c")).toEqual([]);
  // The card begins at 82, 160, on the lower dot of the note.
  board = createGroup(twoNotes(100, 200, "bottom", null), "g", "Group", ["b"]);
  board = changeGroup(board, "g", { collapsed: true });
  expect(drawnOn(board, [], "g")).toEqual(["arrow"]);
  expect(drawnOn(board, [], "a")).toEqual(["arrow"]);
});

test("the drawing on a note leaves the mouse alone, and is away while the note is written", async () => {
  await open(twoNotes(200, -50, "right", "right"));
  const onNote = () => nodeOf("b").querySelector(".arrows-on-top");
  expect(onNote()!.querySelector(".arrow-line")!.getAttribute("d")).toBe(
    document.querySelector(".react-flow__edge .arrow-line")!.getAttribute("d"),
  );
  expect(onNote()!.getAttribute("viewBox")).toBe("200 -50 240 200");
  fireEvent.click(nodeOf("b").querySelector(".note")!);
  expect([...useApp.getState().selection]).toEqual(["b"]);
  act(() => startEditing("b", "body"));
  expect(onNote()).toBeNull();
  act(stopEditing);
  expect(onNote()).toBeTruthy();
  // Apart from each other the two have nothing drawn on them.
  drag(nodeOf("b"), { x: 300, y: 50 }, { x: 800, y: 150 });
  expect(onNote()).toBeNull();
});

test("a photo that covers the end of an arrow has it drawn on it, and no other photo has", () => {
  expect(drawnOn(boardWith({ x: 400, y: 150 }))).toEqual(["arrow"]);
  // The start of an arrow and one without a head are covered just as well.
  expect(drawnOn(boardWith({ x: 100, y: 150, noteId: "a" }))).toEqual(["arrow"]);
  // It lies on the note, away from the dot, or only over the middle of the arrow.
  expect(drawnOn(boardWith({ x: 550, y: 110 }))).toEqual([]);
  expect(drawnOn(boardWith({ x: 400, y: 150 }, "top"))).toEqual([]);
  expect(drawnOn(boardWith({ x: 260, y: 150 }, "bottom"))).toEqual([]);
  // It reaches 3 out of the note, over the tip.
  expect(drawnOn(boardWith({ x: 497, y: 150 }))).toEqual(["arrow"]);
  // Its edge lies on that of the note, so the arrow only touches it.
  expect(drawnOn(boardWith({ x: 500, y: 150 }))).toEqual([]);
  // It sticks to nothing.
  expect(drawnOn(boardWith({ x: 400, y: 150, noteId: null }))).toEqual([]);
});

test("an arrow to the photo itself is not drawn on it, unless it covers the other end", () => {
  let board = connect(boardWith({ x: 700, y: 250 }), "own", "a", "p", "left", "right");
  expect(drawnOn(board)).toEqual([]);
  board = connect(boardWith({ x: 400, y: 150 }), "own", "b", "p", "left", "top");
  expect(drawnOn(board)).toEqual(["arrow", "own"]);
});

test("the arrow on the photo is the same one, looks selected with it, and leaves the mouse alone", async () => {
  await open(boardWith({ x: 400, y: 150 }));
  const onPhoto = () => nodeOf("p").querySelector(".arrows-on-top")!;
  const line = () => onPhoto().querySelector(".arrow-line")!.getAttribute("d");
  const edge = () => document.querySelector(".react-flow__edge .arrow-line")!.getAttribute("d");
  expect(line()).toBe(edge());
  expect(line()).toMatch(/L493\.5\d*,200$/);
  expect(onPhoto().querySelectorAll(".arrow-head")).toHaveLength(1);
  // The box of the drawing is that of the photo, so nothing of it is seen beside the photo.
  const { width, height } = photoSize(useApp.getState().board.photos.p!);
  expect(onPhoto().getAttribute("viewBox")).toBe(`400 150 ${width} ${height}`);

  fireEvent.click(document.querySelector(".react-flow__edge .arrow-target")!);
  expect([...useApp.getState().selection]).toEqual(["arrow"]);
  expect(onPhoto().querySelector(".is-selected")).toBeTruthy();

  // It follows, and it is gone when the photo is pulled away.
  drag(nodeOf("b"), { x: 720, y: 110 }, { x: 760, y: 190 });
  expect(line()).toBe(edge());
  drag(nodeOf("p"), { x: 500, y: 300 }, { x: 900, y: 700 });
  expect(nodeOf("p").querySelector(".arrows-on-top")).toBeNull();
});

test("a photo whose arrows have not changed keeps its identity", () => {
  const board = boardWith({ x: 400, y: 150 });
  const [buildNodes, buildEdges, build] = [createNodeBuilder(), createEdgeBuilder(), createArrowsOnTopBuilder()];
  const photoWith = (selection: string[]) => {
    const input = { board, selection: new Set(selection), editing: null, dragged: new Map() };
    return build(buildNodes(input), buildEdges(input)).find(({ id }) => id === "p");
  };
  const first = photoWith([]);
  expect(photoWith(["a"])).toBe(first);
  expect(photoWith(["arrow"])).not.toBe(first);
});

test("while something is dragged the canvas says so, for the closed hand", async () => {
  await open(boardWith({ x: 400, y: 150 }));
  const isDragging = () => document.querySelector(".canvas.is-dragging") !== null;
  let during = false;
  window.addEventListener("mouseup", () => (during = isDragging()), { capture: true, once: true });
  expect(isDragging()).toBe(false);
  drag(nodeOf("a"), { x: 50, y: 150 }, { x: 90, y: 300 });
  expect(during).toBe(true);
  expect(isDragging()).toBe(false);
});
