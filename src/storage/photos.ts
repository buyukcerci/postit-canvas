import type { Point } from "../board/types";
import type { Picture } from "../board/photos";
import { addPhotos, countPhotos, picturesArrived, useApp } from "../state/store";
import { backend } from "./session";

/** What the file window offers. What a file really is, its content decides. */
export const PICTURE_TYPES = "image/jpeg,image/png,image/webp,image/gif";

const reasons = {
  foreign: "Not a JPG, PNG, WebP or GIF picture",
  damaged: "Damaged",
  tooLarge: "Too large",
};

/** One after the other: what is added first is on the canvas first. */
let lastFiles: Promise<unknown> = Promise.resolve();

/** Adds the pictures among the files and says which files are none. Gives the ids of the photos. */
export function addFiles(
  files: File[],
  center: Point,
  options: { avoidOthers?: boolean } = {},
): Promise<string[]> {
  const added = lastFiles.then(() => addNow(files, center, options));
  lastFiles = added.catch(() => {});
  return added;
}

async function addNow(
  files: File[],
  center: Point,
  options: { avoidOthers?: boolean },
): Promise<string[]> {
  if (files.length === 0) return [];
  const pictures: Picture[] = [];
  /** The names of the files by the reason why they are not added. */
  const problems = new Map<string, string[]>();
  for (const [index, file] of files.entries()) {
    if (files.length > 1) {
      const text = `Adding photo ${index + 1} of ${files.length}…`;
      useApp.setState({ toast: { text, canUndo: false } });
    }
    let reason;
    try {
      const added = await backend.addPhoto(file);
      if (added.status === "ready") {
        const { file, pixelWidth, pixelHeight } = added;
        pictures.push({ file, pixelWidth, pixelHeight });
        continue;
      }
      reason = reasons[added.status];
    } catch (error) {
      // A folder cannot be read either.
      reason = error instanceof DOMException ? "Cannot be read" : String(error);
    }
    problems.set(reason, [...(problems.get(reason) ?? []), file.name]);
  }

  // The same picture may be missing in another photo.
  if (pictures.length > 0) picturesArrived();
  const ids = pictures.length > 0 ? addPhotos(pictures, center, options) : [];
  const texts = [];
  if (ids.length > 1 || problems.size > 0) {
    texts.push(ids.length > 0 ? `${countPhotos(ids.length)} added.` : "Nothing was added.");
  }
  for (const [reason, names] of problems) texts.push(`${reason}: ${names.join(", ")}.`);
  const text = texts.join(" ");
  useApp.setState({ toast: text ? { text, canUndo: ids.length > 0 } : null });
  return ids;
}
