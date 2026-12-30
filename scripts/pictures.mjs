// Pictures for the checks, drawn in the page of the app itself, and the ways they get into it.

/**
 * Draws a picture with an orange corner at its upper left. `orientation` is what a camera
 * writes into a JPG when it was held in another way.
 */
export function drawPicture(page, { width = 800, height = 600, type = "image/jpeg", hue = 200, orientation }) {
  return page
    .evaluate(
      async ({ width, height, type, hue, orientation }) => {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d");
        const sky = context.createLinearGradient(0, 0, 0, height);
        sky.addColorStop(0, `hsl(${hue} 70% 62%)`);
        sky.addColorStop(1, `hsl(${hue + 40} 60% 82%)`);
        context.fillStyle = sky;
        context.fillRect(0, 0, width, height);
        for (const [share, light] of [[0.55, 45], [0.7, 32]]) {
          context.fillStyle = `hsl(${hue - 60} 35% ${light}%)`;
          context.beginPath();
          context.moveTo(0, height);
          for (let x = 0; x <= width * 1.02; x += width / 60) {
            const hill = Math.sin((x / width) * 7 + share * 20 + hue) * 0.08;
            context.lineTo(x, height * (share + hill));
          }
          context.lineTo(width, height);
          context.fill();
        }
        context.fillStyle = "rgb(255 140 0)";
        context.fillRect(0, 0, width / 8, height / 8);
        const blob = await canvas.convertToBlob({ type, quality: 0.9 });
        let bytes = new Uint8Array(await blob.arrayBuffer());
        if (orientation) {
          const exif = [
            ...[0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8],
            ...[0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0],
          ];
          bytes = new Uint8Array([...bytes.slice(0, 2), ...exif, ...bytes.slice(2)]);
        }
        return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
      },
      { width, height, type, hue, orientation },
    )
    .then((text) => Buffer.from(text, "base64"));
}

/** Two frames, red and blue, of 2 x 2 pixels. */
export const gif = Buffer.from(
  "47494638396102000200800100ff00000000ff21ff0b4e45545343415045322e30030100000021f90400320000002c000000000200020000020284510021f90400320000002c00000000020002000002028c530" +
    "03b",
  "hex",
);

/** What the page gets when files are dropped at a place or pasted. The real clipboard is not used. */
export async function giveFiles(page, how, files, place = { x: 0, y: 0 }) {
  const content = files.map(({ name, bytes }) => ({ name, text: Buffer.from(bytes).toString("base64") }));
  await page.evaluate(
    ({ how, content, place }) => {
      const data = new DataTransfer();
      for (const { name, text } of content) {
        const bytes = Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));
        data.items.add(new File([bytes], name));
      }
      const target = document.elementFromPoint(place.x, place.y);
      const all = { bubbles: true, cancelable: true };
      if (how === "paste") {
        (document.activeElement ?? document.body).dispatchEvent(
          new ClipboardEvent("paste", { ...all, clipboardData: data }),
        );
        return;
      }
      const at = { ...all, clientX: place.x, clientY: place.y, dataTransfer: data };
      for (const type of ["dragenter", "dragover", "drop"]) target.dispatchEvent(new DragEvent(type, at));
    },
    { how, content, place },
  );
}
