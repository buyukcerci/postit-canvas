import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, test } from "vitest";
import { App } from "./App";
import { useApp } from "./state/store";
import { openBoard } from "./storage/session";
import css from "./styles.css?raw";
import { fakeBackend } from "./test/backend";
import { systemLook } from "./test/setup";

async function start(backend = fakeBackend()) {
  render(<App />);
  await act(() => openBoard(backend));
  return { backend, toggle: screen.getByRole("button", { name: /^Switch to the/ }) };
}
/** The button names the look that a click gives. */
const isDark = (toggle: HTMLElement) =>
  toggle.getAttribute("aria-label") === "Switch to the light look";

test("without a choice the app follows the system", async () => {
  window.matchMedia = systemLook("dark");
  const { backend, toggle } = await start();
  expect(isDark(toggle)).toBe(true);
  expect(document.documentElement.dataset.look).toBeUndefined();
  expect(backend.settings.look).toBeNull();
});

test("the button works at once, is stored, and is neither a step for undo nor a save", async () => {
  const user = userEvent.setup();
  const { backend, toggle } = await start();
  const { board, past } = useApp.getState();
  await user.click(toggle);
  expect(isDark(toggle)).toBe(true);
  expect(document.documentElement.dataset.look).toBe("dark");
  expect(backend.settings.look).toBe("dark");
  await user.click(toggle);
  expect(backend.settings.look).toBe("light");

  expect(useApp.getState().board).toBe(board);
  expect(useApp.getState().past).toBe(past);
  await act(() => backend.clickClose());
  expect(backend.saves).toBe(0);
});

test("a look that cannot be stored is still shown, with a message", async () => {
  const user = userEvent.setup();
  const { backend, toggle } = await start();
  backend.problem = "no access";
  await user.click(toggle);
  expect(document.documentElement.dataset.look).toBe("dark");
  screen.getByText(/could not be remembered.*no access/);
  expect(useApp.getState().saveStatus.kind).toBe("saved");
});

const colors = new Map(
  [...css.matchAll(/(--[\w-]+): light-dark\((#\w{6}), (#\w{6})\)/g)].map(
    ([, name, light, dark]) => [name!, { light: light!, dark: dark! }] as const,
  ),
);

function contrast(a: string, b: string): number {
  const brightness = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [dark, light] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (light! + 0.05) / (dark! + 0.05);
}

test.each(["light", "dark"] as const)("text and signs can be read in the %s look", (look) => {
  // 4.5 is the usual minimum for text, 3 for lines and signs.
  const pairs: [front: string, back: string, minimum: number][] = [
    ...["--paper", "--canvas", "--surface", "--surface-hover", "--field", "--tag", "--tag-hover", "--notice", "--urgent"].map(
      (back) => ["--ink", back, 4.5] as [string, string, number],
    ),
    ...["--canvas", "--surface", "--field"].map((back) => ["--ink-soft", back, 4.5] as [string, string, number]),
    ["--paper-ink-soft", "--paper", 4.5],
    ["--on-action", "--action", 4.5],
    ["--on-toast", "--toast", 4.5],
    ["--danger", "--surface", 4.5],
    ["--arrow", "--canvas", 3],
    ["--accent", "--canvas", 3],
    ["--accent", "--paper", 3],
    ["--accent", "--surface", 3],
  ];
  const tooWeak = pairs.filter(
    ([front, back, minimum]) =>
      contrast(colors.get(front)![look], colors.get(back)![look]) < minimum,
  );
  expect(tooWeak).toEqual([]);
  // The dots are there, but quieter than everything else.
  const dots = contrast(colors.get("--dots")![look], colors.get("--canvas")![look]);
  expect(dots).toBeGreaterThan(1.3);
  expect(dots).toBeLessThan(2);
});

test("every colour has a value for both looks", () => {
  expect(colors.size).toBeGreaterThan(20);
  const rules = css.slice(css.indexOf("* {"));
  expect(rules.match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi)).toBeNull();
});
