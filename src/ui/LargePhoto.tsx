import { useEffect, useRef, useState } from "react";
import { photoTitle } from "../board/photos";
import type { Photo } from "../board/types";
import { showLarge, useApp } from "../state/store";
import { backend } from "../storage/session";

/** A photo in full quality over the whole window. A click or Esc closes it. */
export function LargePhoto() {
  const dialog = useRef<HTMLDialogElement>(null);
  const photo = useApp((state) => (state.largePhoto ? state.board.photos[state.largePhoto] : undefined));

  useEffect(() => {
    if (photo && !dialog.current?.open) dialog.current?.showModal();
    if (!photo) dialog.current?.close();
  }, [photo]);

  return (
    <dialog
      ref={dialog}
      className="large-photo"
      aria-label={photo ? `Photo: ${photoTitle(photo)}` : "Photo"}
      onClose={() => showLarge(null)}
      onClick={() => dialog.current?.close()}
    >
      {photo && <Full key={photo.file} photo={photo} />}
    </dialog>
  );
}

function Full({ photo }: { photo: Photo }) {
  const [isMissing, setIsMissing] = useState(false);
  const { file, pixelWidth, pixelHeight } = photo;
  const title = photo.title.trim();
  return (
    <figure>
      {isMissing ? (
        <p>The picture file of this photo is missing or damaged.</p>
      ) : (
        <div
          className="large-picture"
          // All of it is visible, and a small picture is not blown up.
          style={{
            width: `min(${pixelWidth}px, 94vw, ${(86 * pixelWidth) / pixelHeight}vh)`,
            aspectRatio: `${pixelWidth} / ${pixelHeight}`,
          }}
        >
          {/* Reading a large picture takes a moment. */}
          <img src={backend.photoUrl(file, "small")} alt="" onError={(event) => (event.currentTarget.hidden = true)} />
          <img src={backend.photoUrl(file, "full")} alt={title} onError={() => setIsMissing(true)} />
        </div>
      )}
      {title && <figcaption>{title}</figcaption>}
    </figure>
  );
}
