import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { AddedPhoto } from "./backend";

/** The small versions that the canvas draws, by the length of their longer side in pixels. */
export const previewSides = { small: 400, large: 1600 };
export type PreviewSize = keyof typeof previewSides;

/** The same limit as in src-tauri/src/photos.rs, so that nothing larger is even read. */
const MAX_BYTES = 100 * 1024 * 1024;

/** The page has no way to a file but by the name of a photo. src-tauri/src/lib.rs answers. */
export function pictureUrl(file: string, size: PreviewSize | "full"): string {
  return `${convertFileSrc("", "photo")}${size}/${file}`;
}

/** Keeps a picture file as it is, makes its small version and gives the size as it is seen. */
export async function keepPicture(file: Blob): Promise<AddedPhoto> {
  if (file.size > MAX_BYTES) return { status: "tooLarge" };
  const added: { status: "ready"; file: string } | { status: "foreign" | "damaged" | "tooLarge" } =
    await invoke("add_photo", await file.arrayBuffer());
  if (added.status !== "ready") return added;
  // Only drawing it tells for sure whether a picture can be shown. This also turns it as it
  // was held in the camera. The file of one that fails is removed at the next start.
  const picture = await createImageBitmap(file).catch(() => null);
  if (!picture) return { status: "damaged" };
  const { width: pixelWidth, height: pixelHeight } = picture;
  // Without a small version one is made when the photo is drawn.
  await savePreview(added.file, "small", picture, pixelWidth, pixelHeight).catch(() => {});
  picture.close();
  return { status: "ready", file: added.file, pixelWidth, pixelHeight };
}

/** One at a time: each needs the whole picture in the memory, which can be hundreds of megabytes. */
let lastPreview: Promise<unknown> = Promise.resolve();

export function makePreview(
  file: string,
  size: PreviewSize,
  isWanted: () => boolean,
): Promise<string | null> {
  const preview = lastPreview.then(async () => {
    if (!isWanted()) return null;
    const url = pictureUrl(file, size);
    // Somebody else may have asked for the same one. Any new address is asked for again.
    if (await loadPicture(`${url}?again`)) return `${url}?again`;
    const full = pictureUrl(file, "full");
    const picture = await loadPicture(full);
    if (!picture) return null;
    try {
      await savePreview(file, size, picture, picture.naturalWidth, picture.naturalHeight);
      return `${url}?made`;
    } catch {
      return full;
    }
  });
  lastPreview = preview.catch(() => {});
  return preview;
}

async function loadPicture(url: string): Promise<HTMLImageElement | null> {
  const picture = new Image();
  // Otherwise the page may show it but not make a smaller one of it.
  picture.crossOrigin = "anonymous";
  picture.src = url;
  return picture.decode().then(
    () => picture,
    () => null,
  );
}

async function savePreview(
  file: string,
  size: PreviewSize,
  picture: CanvasImageSource,
  width: number,
  height: number,
): Promise<void> {
  const scale = Math.min(1, previewSides[size] / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", 0.85));
  // Gives the memory back at once.
  canvas.width = 0;
  if (!blob) throw new Error("the small version could not be made");
  await invoke("save_preview", await blob.arrayBuffer(), { headers: { photo: file, size } });
}
