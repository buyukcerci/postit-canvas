import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test, vi } from "vitest";
import { App } from "../App";
import { connect, createNote, putNote } from "../board/board";
import { changeGroup, createGroup } from "../board/groups";
import { emptyBoard } from "../board/types";
import { select, undo, useApp } from "../state/store";
import * as arrowPath from "./arrowPath";

const routed = vi.spyOn(arrowPath, "routeArrow");
const arrows = () => document.querySelectorAll(".arrow-line").length;

test("a tick keeps the selected arrow and works no arrow out again", async () => {
  const list = { ...createNote("list", { x: 100, y: 100 }, 1), body: "- [ ] süt" };
  let board = putNote(emptyBoard, list);
  // Only the way around the left of this note is in view, so the arrow ends at the hidden node.
  board = putNote(board, createNote("a", { x: 1225, y: 400 }, 1));
  board = putNote(board, createNote("b", { x: 1725, y: 400 }, 1));
  board = connect(board, "outer", "a", "b", "left", "top");
  board = putNote(board, createNote("c", { x: 500, y: 100 }, 1));
  board = connect(board, "inner", "list", "c");
  useApp.setState({ board });
  render(<App />);
  expect(arrows()).toBe(2);

  for (const id of ["outer", "inner"]) {
    act(() => select([id]));
    routed.mockClear();
    await userEvent.setup().click(screen.getByRole("checkbox", { name: "süt" }));
    expect([...useApp.getState().selection]).toEqual([id]);
    expect(arrows()).toBe(2);
    expect(routed).not.toHaveBeenCalled();
    act(undo);
    expect(useApp.getState().board.notes.list!.body).toBe("- [ ] süt");
    expect([...useApp.getState().selection]).toEqual([id]);
  }
});

test("ticking works beside a collapsed group that merges arrows", async () => {
  let board = putNote(emptyBoard, { ...createNote("list", { x: 100, y: 100 }, 1), body: "- [x] süt" });
  for (const id of ["a", "b"]) {
    board = putNote(board, createNote(id, { x: 500, y: 100 }, 1));
    board = connect(board, `to ${id}`, "list", id);
  }
  board = changeGroup(createGroup(board, "g", "Group", ["a", "b"]), "g", { collapsed: true });
  useApp.setState({ board });
  render(<App />);
  expect(arrows()).toBe(1);
  await userEvent.setup().click(screen.getByRole("checkbox", { name: "süt" }));
  expect(useApp.getState().board.notes.list!.body).toBe("- [ ] süt");
  expect(arrows()).toBe(1);
});
