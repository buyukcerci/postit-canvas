import { useReactFlow, useViewportStore, type NodeProps } from "@xyflow/react";
import { memo, useEffect, useRef, useState, type PointerEvent } from "react";
import { PHOTO_BORDER, placeOf, widthFor } from "../board/photos";
import type { Photo } from "../board/types";
import { endResize, resizePhoto, stopEditing, useApp, writePhotoTitle } from "../state/store";
import { previewSides } from "../storage/pictures";
import { Anchor } from "./Anchor";
import { ArrowDrawing } from "./ArrowDrawing";
import { Dots } from "./Dots";
import type { PhotoNodeType } from "./nodes";
import { PhotoPicture } from "./PhotoPicture";

export const PhotoNode = memo(function PhotoNode(props: NodeProps<PhotoNodeType>) {
  const { data, selected, width, height, positionAbsoluteX: x, positionAbsoluteY: y } = props;
  const { photo, editing, arrows } = data;
  const [hovered, setHovered] = useState(false);
  // On a screen with small dots a photo needs more of them than its size on the canvas.
  const isLarge = useViewportStore(
    ({ transform: [, , zoom] }) =>
      Math.max(width!, height!) * zoom * window.devicePixelRatio > previewSides.small * 1.2,
  );
  const title = photo.title.trim();
  return (
    <div
      className="note-place"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <Anchor />
      <figure className="photo" style={{ padding: PHOTO_BORDER, paddingBottom: 0 }}>
        <div className="photo-picture" title="Double-click to see it large">
          <PhotoPicture file={photo.file} isLarge={isLarge} />
        </div>
        {editing ? (
          <TitleInput photo={photo} />
        ) : (
          <figcaption className={title ? "photo-title" : "photo-title is-empty"} title={title || undefined}>
            {title || (selected ? "Double-click for a title" : "")}
          </figcaption>
        )}
      </figure>
      {arrows && (
        <svg className="photo-arrows" viewBox={`${x} ${y} ${width} ${height}`} aria-hidden>
          {arrows.map(({ id, selected, picture }) => (
            <g key={id} className={selected ? "is-selected" : undefined}>
              <ArrowDrawing {...picture} />
            </g>
          ))}
        </svg>
      )}
      {hovered && !editing && <Dots />}
      {(hovered || selected) && !editing && <Corner photo={photo} />}
    </div>
  );
});

/** Pulls the photo to another size. Everything of one pull is one step for undo. */
function Corner({ photo }: { photo: Photo }) {
  const { screenToFlowPosition } = useReactFlow();
  /** The name of the pull, and how far beside the corner the mouse has taken hold. */
  const pull = useRef<{ name: string; x: number; y: number } | null>(null);

  const mouseOnPhoto = (event: PointerEvent) => {
    const { board } = useApp.getState();
    const at = screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false });
    const place = placeOf(board, board.photos[photo.id] ?? photo);
    return { x: at.x - place.x, y: at.y - place.y };
  };
  const end = () => {
    if (pull.current) endResize(photo.id, pull.current.name);
    pull.current = null;
  };
  return (
    <div
      className="photo-corner nodrag nopan"
      title="Drag to change the size"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const mouse = mouseOnPhoto(event);
        const box = event.currentTarget.parentElement!;
        pull.current = {
          name: `resize ${crypto.randomUUID()}`,
          x: box.offsetWidth - mouse.x,
          y: box.offsetHeight - mouse.y,
        };
      }}
      onPointerMove={(event) => {
        if (!pull.current) return;
        const { name, x, y } = pull.current;
        const mouse = mouseOnPhoto(event);
        resizePhoto(photo.id, widthFor(photo, { x: mouse.x + x, y: mouse.y + y }), name);
      }}
      onPointerUp={end}
      onLostPointerCapture={end}
    />
  );
}

function TitleInput({ photo }: { photo: Photo }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  return (
    <input
      ref={input}
      className="photo-title nodrag nopan"
      aria-label="Title of the photo"
      placeholder="Title"
      value={photo.title}
      onChange={(event) => writePhotoTitle(photo.id, event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        const node = event.currentTarget.closest<HTMLElement>(".react-flow__node");
        stopEditing();
        node?.focus({ preventScroll: true });
      }}
    />
  );
}
