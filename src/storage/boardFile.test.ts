import { expect, test } from "vitest";
import { fromFile, toFile, type BoardFile } from "./boardFile";
import sample from "./sample-board.json";

// src-tauri/src/board.rs reads the same sample, so both sides agree on the format.
// It also turns files of older versions into the current one before they get here.
test("the sample file goes through the app unchanged", () => {
  expect(toFile(fromFile(sample as BoardFile))).toEqual(sample);
});

test("a deleted photo from a file that was changed by hand has an allowed size too", () => {
  const file = structuredClone(sample) as BoardFile;
  const [entry] = file.deletedPhotos;
  const withWidth = (id: string, width: number) => ({ ...entry!, photo: { ...entry!.photo, id, width } });
  file.deletedPhotos = [withWidth("wide", 90000), withWidth("thin", 1), withWidth("normal", 240)];
  const { deletedPhotos } = fromFile(file);
  expect(deletedPhotos.wide!.photo.width).toBe(1200);
  expect(deletedPhotos.thin!.photo.width).toBe(96);
  expect(deletedPhotos.normal).toEqual(file.deletedPhotos[2]);
});

test("photos never point to something that is not there, and have an allowed size", () => {
  const file = structuredClone(sample) as BoardFile;
  file.photos[0]!.noteId = "nothing";
  file.photos[1]!.groupId = "nothing";
  file.photos[1]!.width = 90000;
  const { photos } = fromFile(file);
  expect(photos["photo-1"]).toMatchObject({ noteId: null, x: 20.5, y: 150 });
  expect(photos["photo-2"]!.groupId).toBeNull();
  expect(photos["photo-2"]!.width).toBeLessThan(1200);
});
