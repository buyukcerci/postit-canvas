import { expect, test } from "vitest";
import { fromFile, toFile, type BoardFile } from "./boardFile";
import sample from "./sample-board.json";

// src-tauri/src/board.rs reads the same sample, so both sides agree on the format.
// It also turns files of older versions into the current one before they get here.
test("the sample file goes through the app unchanged", () => {
  expect(toFile(fromFile(sample as BoardFile))).toEqual(sample);
});
