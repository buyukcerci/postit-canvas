import { useEffect, useRef, useState } from "react";
import { useApp } from "../state/store";
import { backend } from "../storage/session";
import type { PreviewSize } from "../storage/pictures";

/**
 * The picture of a photo in a small version. That is enough for the canvas, and the full
 * pictures of many photos would fill the memory. Without a picture there is an empty frame.
 */
export function PhotoPicture({ file, isLarge = false }: { file: string; isLarge?: boolean }) {
  // An import can bring the file of a photo that was missing until then.
  const round = useApp((state) => state.pictureRound);
  const [missingIn, setMissingIn] = useState(-1);
  if (missingIn === round) {
    return (
      <span className="photo-missing">
        <MissingPicture />
        Picture missing
      </span>
    );
  }
  return (
    <>
      <Version key={`${file} ${round}`} file={file} size="small" onMissing={() => setMissingIn(round)} />
      {/* The small one stays below until this one is there. */}
      {isLarge && <Version key={`${file} ${round} large`} file={file} size="large" />}
    </>
  );
}

function MissingPicture() {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 4l16 16M8.5 5H19a1 1 0 0 1 1 1v10.5M18 19H5a1 1 0 0 1-1-1V6M4 16l4.5-4.5 5 5" />
    </svg>
  );
}

function Version(props: { file: string; size: PreviewSize; onMissing?: () => void }) {
  const { file, size, onMissing } = props;
  const [url, setUrl] = useState(() => backend.photoUrl(file, size));
  const isMade = useRef(false);
  const isShown = useRef(true);
  useEffect(() => {
    isShown.current = true;
    return () => void (isShown.current = false);
  }, []);

  const make = async () => {
    // This version was made or read again just now, and still there is no picture.
    if (isMade.current) return onMissing?.();
    isMade.current = true;
    const made = await backend.makePreview(file, size, () => isShown.current);
    if (!isShown.current) return;
    if (made) setUrl(made);
    else onMissing?.();
  };
  return <img src={url} alt="" draggable={false} decoding="async" onError={() => void make()} />;
}
