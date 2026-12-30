import type { ArrowPicture } from "./arrowPicture";

/** The line, its heads and the number of its arrows. */
export function ArrowDrawing({ line, heads, middle, count }: ArrowPicture) {
  return (
    <>
      <path className="react-flow__edge-path arrow-line" d={line} />
      {heads.map((head) => (
        <path key={head} className="arrow-head" d={head} />
      ))}
      {count > 1 && (
        <g transform={`translate(${middle.x},${middle.y})`}>
          <title>Expand the group to see each of these arrows</title>
          <circle className="arrow-count" r={11} />
          <text className="arrow-count-text" textAnchor="middle" dy="0.35em">
            {count}
          </text>
        </g>
      )}
    </>
  );
}
