import { describe, expect, test } from "vitest";
import { contains, dotOf, facingSide, noteRect } from "../board/geometry";
import { COLLAPSED_SIZE } from "../board/groups";
import type { Point, Rect, Side } from "../board/types";
import { drawHead, drawLine, middleOf, routeArrow } from "./arrowPath";

const sides: Side[] = ["top", "right", "bottom", "left"];
const a = noteRect({ x: 0, y: 0 });

/** Places along a drawn line, with the round corners as the browser draws them. */
function placesOn(line: string): Point[] {
  const places: Point[] = [];
  let at = { x: 0, y: 0 };
  for (const [, kind, numbers] of line.matchAll(/([MLQ])([^MLQ]+)/g)) {
    const [x1, y1, x2, y2] = numbers!.split(/[ ,]/).map(Number) as [number, number, number, number];
    const [bend, end] = kind === "Q" ? [{ x: x1, y: y1 }, { x: x2, y: y2 }] : [at, { x: x1, y: y1 }];
    for (let step = 0; step <= 20; step++) {
      const t = step / 20;
      const mix = (from: number, middle: number, to: number) =>
        kind === "Q" ? (1 - t) ** 2 * from + 2 * t * (1 - t) * middle + t ** 2 * to : from + t * (to - from);
      if (kind !== "M") places.push({ x: mix(at.x, bend.x, end.x), y: mix(at.y, bend.y, end.y) });
    }
    at = end;
  }
  return places;
}

/** The same without the two ends, which lie on the edges of the notes. */
const placesBetween = (line: string) => placesOn(line).slice(1, -1);

const near = (point: Point, other: Point) => Math.hypot(point.x - other.x, point.y - other.y);

/** How far a place is from a note, 0 when it is on it. */
const awayFrom = ({ x, y, width, height }: Rect, place: Point) =>
  Math.hypot(
    Math.max(x - place.x, 0, place.x - x - width),
    Math.max(y - place.y, 0, place.y - y - height),
  );

const THICKEST = 3;

/** How far the end of a line, as thick as it gets, sticks out of the head at the end of the points. */
function stickingOut(line: string, points: Point[]): number {
  const [fromX, fromY, x, y] = line.match(/-?\d[\d.]*(e-?\d+)?/g)!.map(Number).slice(-4) as [number, number, number, number];
  const long = near({ x: fromX, y: fromY }, { x, y });
  const across = { x: (fromY - y) / long, y: (x - fromX) / long };
  const [tip, one, two] = drawHead(points).match(/-?\d[\d.]*(e-?\d+)?,-?\d[\d.]*(e-?\d+)?/g)!.map((place) => {
    const [x, y] = place.split(",").map(Number) as [number, number];
    return { x, y };
  }) as [Point, Point, Point];
  const base = { x: (one.x + two.x) / 2, y: (one.y + two.y) / 2 };
  const length = near(tip, base);
  const back = { x: (base.x - tip.x) / length, y: (base.y - tip.y) / length };
  return Math.max(
    ...[-THICKEST / 2, THICKEST / 2].map((side) => {
      const [dx, dy] = [x + across.x * side - tip.x, y + across.y * side - tip.y];
      const behind = dx * back.x + dy * back.y;
      const beside = Math.abs(dx * back.y - dy * back.x);
      return Math.max(-behind, beside - (behind / length) * (near(one, two) / 2));
    }),
  );
}

/** Nothing of the line is seen beside the tip, with a head at the end, at the start and at both. */
function expectSharpTips(points: Point[], at = "") {
  const whole = drawLine(points);
  for (const [headAtStart, headAtEnd] of [[false, true], [true, false], [true, true]] as const) {
    const line = drawLine(points, { headAtStart, headAtEnd });
    const places = placesOn(line);
    expect(line, at).not.toMatch(/NaN|Infinity|undefined/);
    for (const [hasHead, way, lineThere, end] of [
      [headAtEnd, points, line, places.at(-1)],
      [headAtStart, points.toReversed(), turned(line), places[0]],
    ] as const) {
      const tip = way.at(-1)!;
      if (!end) {
        // There is only a line when it is longer than what its heads cover.
        for (const place of placesOn(whole)) {
          expect(Math.min(near(place, points[0]!), near(place, points.at(-1)!)), at).toBeLessThan(6.7);
        }
      } else if (hasHead) {
        // It reaches the head, and with too little room for the head it comes from the side.
        expect(near(end, tip), at).toBeLessThan(6.7);
        const isShort = near(tip, way.at(-2)!) < 7;
        expect(stickingOut(lineThere, way), at).toBeLessThan(isShort ? 1.4 : 0);
      } else {
        expect(near(end, tip), at).toBeCloseTo(0);
      }
    }
  }
}

/** The same line from its end to its start. */
function turned(line: string): string {
  const places = line.match(/[-\d.e]+,[-\d.e]+/g)!.toReversed();
  const kinds = line.match(/[LQ]/g)?.toReversed() ?? [];
  return `M${places.shift()}${kinds.map((kind) => (kind === "Q" ? `Q${places.shift()} ${places.shift()}` : `L${places.shift()}`)).join("")}`;
}

describe("an arrow between notes that touch, overlap or almost touch", () => {
  const others: [string, Rect][] = [
    ["overlap at a corner", noteRect({ x: 200, y: 100 })],
    ["overlap at a corner, just below a dot", noteRect({ x: 200, y: 110 })],
    ["overlap a lot", noteRect({ x: -60, y: 50 })],
    ["touch side by side", noteRect({ x: 240, y: 0 })],
    ["touch above, moved sideways", noteRect({ x: 130, y: -200 })],
    ["have 1 between them", noteRect({ x: 241, y: 0 })],
    ["have 4 between them, one lower", noteRect({ x: 244, y: 70 })],
    ["have 3 between them, above", noteRect({ x: -50, y: -203 })],
    ["overlap, with a corner next to a dot", noteRect({ x: -29, y: -101 })],
    ["have 6 between them, with an edge in line with a dot", noteRect({ x: -120, y: -206 })],
  ];
  const cases = others.flatMap(([how, b]) =>
    sides.flatMap((from) => sides.map((to) => [from, to, how, b] as const)),
  );
  // A dot that lies under the other note cannot be reached.
  const reachable = cases.filter(
    ([from, to, , b]) => !contains(b, dotOf(a, from, 0.5)) && !contains(a, dotOf(b, to, 0.5)),
  );

  test.each(reachable)("from %s to %s when they %s is all in sight", (fromSide, toSide, _, b) => {
    const points = routeArrow({ rect: a, side: fromSide }, { rect: b, side: toSide });
    expectSharpTips(points);
    for (const place of placesBetween(drawLine(points))) {
      expect(Math.min(awayFrom(a, place), awayFrom(b, place))).toBeGreaterThan(0);
    }
    for (const [rect, side, first, second] of [
      [a, fromSide, points[0]!, points[1]!],
      [b, toSide, points.at(-1)!, points.at(-2)!],
    ] as const) {
      const dot = dotOf(rect, side);
      const along = side === "left" || side === "right" ? "y" : "x";
      expect(first).toEqual(dot);
      expect(second[along]).toBeCloseTo(dot[along]);
      expect(near(second, dot)).toBeGreaterThan(near(first, dot));
    }
  });

  test.each([0, 1, 2, 4])("keeps its distance on the outside with %s between the notes", (gap) => {
    const b = noteRect({ x: 240 + gap, y: 0 });
    for (const [from, to] of [["left", "right"], ["top", "top"], ["top", "right"], ["bottom", "top"]] as const) {
      const points = routeArrow({ rect: a, side: from }, { rect: b, side: to });
      const [start, end] = [dotOf(a, from), dotOf(b, to)];
      expectSharpTips(points);
      for (const place of placesOn(drawLine(points))) {
        // Only the straight pieces at the dots are closer.
        if (Math.min(near(place, start), near(place, end)) < 30) continue;
        expect(Math.min(awayFrom(a, place), awayFrom(b, place))).toBeGreaterThan(20);
      }
    }
  });
});

describe("an arrow between two dots", () => {
  const others: [string, Rect][] = [
    ["right", noteRect({ x: 500, y: 0 })],
    ["left and a little lower", noteRect({ x: -400, y: 60 })],
    ["above", noteRect({ x: 30, y: -500 })],
    ["below on the right", noteRect({ x: 600, y: 700 })],
    ["right with the usual gap", noteRect({ x: 264, y: 0 })],
    ["below, very close", noteRect({ x: 100, y: 206 })],
  ];
  const cases = others.flatMap(([place, b]) =>
    sides.flatMap((from) => sides.map((to) => [from, to, place, b] as const)),
  );

  test.each(cases)("from %s to %s of a note %s crosses neither note", (fromSide, toSide, _, b) => {
    const points = routeArrow({ rect: a, side: fromSide }, { rect: b, side: toSide });
    expectSharpTips(points);
    const places = placesOn(drawLine(points));
    for (const place of places.slice(1, -1)) {
      expect(contains(a, place)).toBe(false);
      expect(contains(b, place)).toBe(false);
    }
    expect(places[0]).toEqual(dotOf(a, fromSide));
    expect(places.at(-1)).toEqual(dotOf(b, toSide));
    // Both ends are straight outside of their dot, so the head points into the note.
    for (const [rect, side, first, second] of [
      [a, fromSide, points[0]!, points[1]!],
      [b, toSide, points.at(-1)!, points.at(-2)!],
    ] as const) {
      const dot = dotOf(rect, side);
      const isAcross = side === "left" || side === "right";
      expect(isAcross ? second.y : second.x).toBeCloseTo(isAcross ? dot.y : dot.x);
      expect(near(second, dot)).toBeGreaterThan(near(first, dot));
    }
  });
});

describe("an arrow touches what it is attached to", () => {
  const sizes = [
    ["note", { width: a.width, height: a.height }],
    ["photo", { width: 233, height: 171 }],
    ["collapsed group", COLLAPSED_SIZE],
  ] as const;
  const cases = sizes.flatMap(([from, one]) => sizes.map(([to, other]) => [from, to, one, other] as const));

  test.each(cases)("from a %s to a %s, at every side", (_, __, one, other) => {
    for (const space of [0.5, 3, 6, 12, 40, 300]) {
      const from = { x: 10, y: 20, ...one };
      const to = { x: 10 + one.width + space, y: 50, ...other };
      for (const fromSide of sides) {
        for (const toSide of sides) {
          const points = routeArrow({ rect: from, side: fromSide }, { rect: to, side: toSide });
          const at = `${fromSide} to ${toSide}, ${space} apart`;
          expect([points[0], points.at(-1)], at).toEqual([dotOf(from, fromSide), dotOf(to, toSide)]);
          expectSharpTips(points, at);
          // The tip is the first place of the head.
          const { x, y } = dotOf(to, toSide);
          expect(drawHead(points), at).toMatch(new RegExp(`^M${x},${y}L`));
        }
      }
    }
  });

  test("at the mouse too, while it is dragged", () => {
    const points = routeArrow({ rect: a, side: "right" }, { rect: { x: 500, y: 300, width: 0, height: 0 }, side: null });
    expect([points[0], points.at(-1)]).toEqual([{ x: 240, y: 100 }, { x: 500, y: 300 }]);
  });

  // The corners and the start and end of each bend, as they were when there was a gap of 5 at the dots.
  test.each<[string, Rect, Side, Side, Point[], string]>([
    ["to the facing side", noteRect({ x: 500, y: 0 }), "right", "left", [{ x: 270, y: 100 }, { x: 470, y: 100 }], "L257.5,100Q270,100 282.5,100L457.5,100Q470,100 482.5,100"],
    ["to a lower note", noteRect({ x: 500, y: 200 }), "right", "left", [{ x: 270, y: 100 }, { x: 470, y: 300 }], "L257.5,100Q270,100 278.83883476483186,108.83883476483184L461.16116523516814,291.16116523516814Q470,300 482.5,300"],
    ["around the note", noteRect({ x: 500, y: 0 }), "left", "top", [{ x: -30, y: 100 }, { x: -30, y: -30 }, { x: 620, y: -30 }], "L-17.5,100Q-30,100 -30,87.5L-30,-6Q-30,-30 -5.9999999999999964,-30L607.5,-30Q620,-30 620,-17.5"],
    ["with 24 between them", noteRect({ x: 264, y: 0 }), "top", "left", [{ x: 120, y: -30 }, { x: 252, y: -30 }, { x: 252, y: 100 }], "L120,-17.5Q120,-30 132.5,-30L228,-30Q252,-30 252,-6L252,96.5Q252,100 255.5,100"],
    ["with 12 between them", noteRect({ x: 252, y: 0 }), "right", "right", [{ x: 246, y: 100 }, { x: 246, y: -30 }, { x: 522, y: -30 }, { x: 522, y: 100 }], "L244.5,100Q246,100 246,98.5L246,-6Q246,-30 270,-30L498,-30Q522,-30 522,-6L522,87.5Q522,100 509.5,100"],
    ["with 6 between them", noteRect({ x: 246, y: 0 }), "bottom", "left", [{ x: 120, y: 230 }, { x: 243, y: 230 }, { x: 243, y: 100 }], "L120,217.5Q120,230 132.5,230L219,230Q243,230 243,206L243,100.75Q243,100 243.75,100"],
  ])("and turns at the same places as with a gap: %s", (_, b, from, to, corners, bends) => {
    const points = routeArrow({ rect: a, side: from }, { rect: b, side: to });
    expect(points.slice(1, -1)).toEqual(corners);
    expect(drawLine(points).match(/L[^LQ]*Q[^LQ]*/g)!.join("")).toBe(bends);
  });
});

test("without chosen dots it joins the sides that face each other, straight when it can", () => {
  const right = routeArrow({ rect: a, side: null }, { rect: noteRect({ x: 500, y: 0 }), side: null });
  expect(drawLine(right)).toMatch(/^M240,100L/);
  for (const { y } of placesOn(drawLine(right))) expect(y).toBeCloseTo(100);
  const above = routeArrow({ rect: a, side: null }, { rect: noteRect({ x: 0, y: -500 }), side: null });
  expect([above[0], above.at(-1)]).toEqual([{ x: 120, y: 0 }, { x: 120, y: -300 }]);
});

test("with one chosen dot the other end faces the place where the line leaves", () => {
  const b = noteRect({ x: 500, y: 0 });
  const points = routeArrow({ rect: a, side: null }, { rect: b, side: "top" });
  expect(points.at(-1)).toEqual({ x: 620, y: 0 });
  expect(points[0]).toEqual({ x: 240, y: 100 });
});

describe("a side that nobody has chosen, when the boxes overlap", () => {
  /** The places of the dots where an arrow can end: not under the other box. */
  const openDots = (rect: Rect, chosen: Side | null, other: Rect) =>
    (chosen ? [chosen] : sides)
      .filter((side) => !contains(other, dotOf(rect, side, 0.5)))
      .map((side) => dotOf(rect, side));

  test("the line to a card on the note takes a side of the card that is free", () => {
    const card = { x: 200, y: 80, ...COLLAPSED_SIZE };
    const points = routeArrow({ rect: a, side: "left" }, { rect: card, side: null });
    expectSharpTips(points);
    expect(points[0]).toEqual({ x: 0, y: 100 });
    // Not the left side, which is on the note.
    expect(points.at(-1)).toEqual({ x: 320, y: 148 });
    for (const place of placesBetween(drawLine(points))) {
      expect(contains(a, place) || contains(card, place)).toBe(false);
    }
  });

  test.each([
    ["note", { width: a.width, height: a.height }],
    ["card", COLLAPSED_SIZE],
  ])("is free and the whole line in sight wherever the %s lies, if there is one", (_, size) => {
    let found = 0;
    for (let x = -size.width + 10; x < a.width; x += 23) {
      for (let y = -size.height + 7; y < a.height; y += 19) {
        const b = { x, y, ...size };
        for (const [from, to] of [[null, null], ...sides.flatMap((s) => [[s, null], [null, s]])] as [Side | null, Side | null][]) {
          const starts = openDots(a, from, b);
          const ends = openDots(b, to, a);
          if (starts.length === 0 || ends.length === 0) continue;
          found++;
          const points = routeArrow({ rect: a, side: from }, { rect: b, side: to });
          const at = `${from} to ${to}, at ${x}, ${y}`;
          expectSharpTips(points, at);
          expect(starts.some((dot) => near(dot, points[0]!) < 0.001), at).toBe(true);
          expect(ends.some((dot) => near(dot, points.at(-1)!) < 0.001), at).toBe(true);
          for (const place of placesBetween(drawLine(points))) {
            expect(Math.min(awayFrom(a, place), awayFrom(b, place)), at).toBeGreaterThan(0);
          }
        }
      }
    }
    expect(found).toBeGreaterThan(500);
  });

  test.each<[string, Rect]>([
    ["side by side", noteRect({ x: 240, y: 0 })],
    ["side by side, one lower", noteRect({ x: -240, y: 70 })],
    ["one above the other", noteRect({ x: 0, y: 200 })],
    ["one above the other, moved sideways", noteRect({ x: 130, y: -200 })],
    ["at a corner", noteRect({ x: 240, y: 200 })],
    ["with a card", { x: 240, y: 66, ...COLLAPSED_SIZE }],
  ])("it is free as well when they touch %s, and the line goes around them", (_, b) => {
    for (const [from, to] of [[null, null], ...sides.flatMap((s) => [[s, null], [null, s]])] as [Side | null, Side | null][]) {
      const starts = openDots(a, from, b);
      const ends = openDots(b, to, a);
      if (starts.length === 0 || ends.length === 0) continue;
      const points = routeArrow({ rect: a, side: from }, { rect: b, side: to });
      expectSharpTips(points, `${from} to ${to}`);
      expect(starts.some((dot) => near(dot, points[0]!) < 0.001), `${from} to ${to}`).toBe(true);
      expect(ends.some((dot) => near(dot, points.at(-1)!) < 0.001), `${from} to ${to}`).toBe(true);
      for (const place of placesBetween(drawLine(points))) {
        expect(Math.min(awayFrom(a, place), awayFrom(b, place)), `${from} to ${to}`).toBeGreaterThan(0);
      }
    }
  });

  test("a line that is in sight already keeps its sides", () => {
    // The right dot is free, and it is the one that faces the other note.
    const points = routeArrow({ rect: a, side: null }, { rect: noteRect({ x: 200, y: 150 }), side: "right" });
    expect(points[0]).toEqual({ x: 240, y: 100 });
  });

  test("boxes that do not overlap keep the sides that face each other", () => {
    for (const b of [noteRect({ x: 241, y: 90 }), noteRect({ x: -300, y: 150 }), noteRect({ x: 200, y: 230 })]) {
      const facing = [facingSide(a, b), facingSide(b, a)] as const;
      expect(routeArrow({ rect: a, side: null }, { rect: b, side: null })).toEqual(
        routeArrow({ rect: a, side: facing[0] }, { rect: b, side: facing[1] }),
      );
    }
  });
});

describe("chosen dots that lie on each other", () => {
  const route = (b: Rect, from: Side, to: Side) => routeArrow({ rect: a, side: from }, { rect: b, side: to });

  test("have a short line through them, out of the one note and into the other", () => {
    expect(route(noteRect({ x: 240, y: 0 }), "right", "left")).toEqual([{ x: 222, y: 100 }, { x: 240, y: 100 }, { x: 258, y: 100 }]);
    expect(route(noteRect({ x: 0, y: -200 }), "top", "bottom")).toEqual([{ x: 120, y: 18 }, { x: 120, y: 0 }, { x: 120, y: -18 }]);
    // The upper dot of the other note is the right one of the first, so the line has a corner.
    const [start, corner, end] = route(noteRect({ x: 117, y: 96 }), "right", "top");
    expect(corner).toEqual({ x: 238.5, y: 98 });
    expect([start!.y, end!.x]).toEqual([100, 237]);
    expect(start!.x).toBeLessThan(222);
    expect(end!.y).toBeGreaterThan(114);
    // On the same side it comes from outside.
    expect(route(noteRect({ x: -10, y: 0 }), "right", "right")).toEqual([{ x: 263, y: 100 }, { x: 235, y: 100 }, { x: 207, y: 100 }]);
  });

  test("also when they only almost do, and it always points into the other note", () => {
    for (const [x, y] of [[230, 0], [220, 5], [240, 20], [236, -12]] as const) {
      const b = noteRect({ x, y });
      const points = route(b, "right", "left");
      expectSharpTips(points);
      expect(near(points[0]!, points.at(-1)!), `${x}, ${y}`).toBeGreaterThanOrEqual(36);
      expect(points[0]!.x).toBeLessThan(240);
      expect(points.at(-1)!.x).toBeGreaterThan(x);
      expect(points.at(-1)!.x).toBeGreaterThan(points[0]!.x);
    }
  });

  test("dots that lie apart keep the straight line between them", () => {
    expect(route(noteRect({ x: 140, y: 0 }), "right", "left")).toEqual([{ x: 240, y: 100 }, { x: 140, y: 100 }]);
  });
});

describe("the end of the line", () => {
  test("is in the middle of a head, and without a head at the end of the way", () => {
    const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
    const ends = (headAtStart: boolean, headAtEnd: boolean) => {
      const places = placesOn(drawLine(points, { headAtStart, headAtEnd }));
      return [places[0]!.x, places.at(-1)!.x];
    };
    expect(drawLine(points)).toBe("M0,0L100,0");
    expect(ends(false, true)).toEqual([0, expect.closeTo(93.5)]);
    expect(ends(true, false)).toEqual([expect.closeTo(6.5), 100]);
    expect(ends(true, true)).toEqual([expect.closeTo(6.5), expect.closeTo(93.5)]);
  });

  test("fits the head in every direction, also of the shortest arrow to the mouse", () => {
    for (const length of [0, 0.5, 5, 8, 13, 20, 60, 400]) {
      for (let turn = 0; turn < 24; turn++) {
        const [x, y] = [Math.cos((turn * Math.PI) / 12) * length, Math.sin((turn * Math.PI) / 12) * length];
        expectSharpTips([{ x: 7, y: 9 }, { x: 7 + x, y: 9 + y }], `${length}, ${turn}`);
        // Closer to the dot the whole arrow is smaller than its line is thick.
        if (length < 5) continue;
        const mouse = { x: 240 + x, y: 100 + y, width: 0, height: 0 };
        expectSharpTips(routeArrow({ rect: a, side: "right" }, { rect: mouse, side: null }), `mouse ${length}, ${turn}`);
      }
    }
  });
});

test("notes on top of each other still have a line that can be drawn", () => {
  for (const at of [{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 240, y: 0 }]) {
    const points = routeArrow({ rect: a, side: null }, { rect: noteRect(at), side: null });
    expectSharpTips(points);
    const { x, y } = middleOf(points);
    expect(`${drawLine(points)}${drawHead(points)}${x}${y}`).not.toMatch(/NaN|Infinity|undefined/);
  }
});
