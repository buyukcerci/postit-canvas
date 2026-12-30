import { expect, test } from "vitest";
import { readCopy } from "./clipboard";
import sample from "./sample-board.json";

type Loose = Record<string, any>;
const changed = (change: (file: Loose) => void) => {
  const file = structuredClone(sample) as Loose;
  change(file);
  return readCopy(JSON.stringify(file));
};

test("the notes, photos and arrows of the sample file are read, without its groups", () => {
  const copy = readCopy(JSON.stringify(sample))!;
  expect(Object.keys(copy.notes)).toEqual(sample.notes.map(({ id }) => id));
  expect(Object.keys(copy.photos)).toEqual(sample.photos.map(({ id }) => id));
  expect(Object.keys(copy.arrows)).toEqual(sample.arrows.map(({ id }) => id));
  expect(copy).toMatchObject({ groups: {}, deleted: {}, deletedPhotos: {} });
  expect([...Object.values(copy.notes), ...Object.values(copy.photos)].every((item) => item.groupId === null)).toBe(true);
});

test("anything else than a whole board is refused", () => {
  for (const text of ["", "null", "[]", "{}", "{ broken", '"text"', '{"version":3}']) expect(readCopy(text)).toBeNull();
  const changes: Record<string, (file: Loose) => void> = {
    "a newer version": (file) => (file.version = 4),
    "no list": (file) => (file.notes = {}),
    "nothing in it": (file) => (file.notes = file.photos = file.arrows = []),
    "null for a note": (file) => (file.notes[0] = null),
    "a title that is no text": (file) => (file.notes[0].title = 7),
    "a missing text": (file) => delete file.notes[0].body,
    "half a character": (file) => (file.notes[0].body = "\ud83d"),
    "a tag that is no text": (file) => (file.notes[0].tags = ["a", null]),
    "no place": (file) => (file.notes[0].x = null),
    "a place far away": (file) => (file.notes[0].y = 1e300),
    "two equal ids": (file) => (file.photos[0].id = file.notes[0].id),
    "a picture without a size": (file) => (file.photos[0].pixelWidth = 0),
    "a picture with half a pixel": (file) => (file.photos[0].pixelHeight = 1.5),
    "a picture that is far too large": (file) => (file.photos[0].pixelHeight = 2 ** 32),
    "a file name that is no text": (file) => (file.photos[0].file = ["a.jpg"]),
    "a direction that is no answer": (file) => (file.arrows[0].directed = "yes"),
  };
  for (const [what, change] of Object.entries(changes)) expect(changed(change), what).toBeNull();
});

test("wrong sides, links to nothing, second arrows and unknown fields do no harm", () => {
  const copy = changed((file) => {
    const [first] = file.arrows;
    file.arrows = [
      { ...first, fromSide: "middle", toSide: "top" },
      { ...first, id: "again", from: first.to, to: first.from },
      { ...first, id: "loop", to: first.from },
      { ...first, id: "nowhere", to: "nothing" },
    ];
    file.photos[0].noteId = "nothing";
    file.photos[0].width = 90000;
    file.notes[0].surprise = "x";
  })!;
  expect(Object.values(copy.arrows)).toMatchObject([{ fromSide: null, toSide: "top" }]);
  const photo = Object.values(copy.photos)[0]!;
  expect(photo.noteId).toBeNull();
  expect(photo.width).toBeLessThanOrEqual(1200);
  expect(Object.values(copy.notes)[0]).not.toHaveProperty("surprise");
});
