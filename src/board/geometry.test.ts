import { expect, test } from "vitest";
import { closestOutside, type Area } from "./geometry";

test("the closest place outside of all areas is found, whatever they look like", () => {
  let seed = 1;
  const random = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  const SIZE = 24;
  for (let round = 0; round < 300; round++) {
    const areas: Area[] = Array.from({ length: 1 + random(12) }, () => {
      const [left, top] = [random(SIZE), random(SIZE)];
      return {
        left: random(12) === 0 ? -Infinity : left,
        top,
        right: left + 1 + random(10),
        bottom: random(12) === 0 ? Infinity : top + 1 + random(10),
      };
    });
    const wanted = { x: random(SIZE), y: random(SIZE) };
    const isFree = (x: number, y: number) =>
      !areas.some(({ left, top, right, bottom }) => left < x && x < right && top < y && y < bottom);
    let closest = Infinity;
    for (let x = -SIZE; x <= 3 * SIZE; x++) {
      for (let y = -SIZE; y <= 3 * SIZE; y++) {
        if (isFree(x, y)) closest = Math.min(closest, Math.hypot(x - wanted.x, y - wanted.y));
      }
    }
    const found = closestOutside(wanted, areas)!;
    expect(isFree(found.x, found.y)).toBe(true);
    expect(Math.hypot(found.x - wanted.x, found.y - wanted.y)).toBeCloseTo(closest);
  }
});

test("there may be no place outside of the areas", () => {
  const all = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
  expect(closestOutside({ x: 0, y: 0 }, [all])).toBeUndefined();
});
