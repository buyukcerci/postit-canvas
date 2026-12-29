import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createAutosave, LONGEST_WAIT_MS, QUIET_MS, RETRY_MS, type SaveStatus } from "./autosave";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setUp() {
  const world = {
    content: { text: "" },
    disk: "",
    problem: null as string | null,
    writes: 0,
    slow: 0,
    statuses: [] as SaveStatus["kind"][],
  };
  const autosave = createAutosave({
    read: () => world.content,
    write: async (content) => {
      if (world.slow) await new Promise((done) => setTimeout(done, world.slow));
      if (world.problem) throw new Error(world.problem);
      world.writes++;
      world.disk = content.text;
      return { backupProblem: null };
    },
    onStatus: (status) => world.statuses.push(status.kind),
  });
  const change = (text: string) => {
    world.content = { text };
    autosave.changed();
  };
  return { world, autosave, change };
}

test("quick changes are saved together, soon after the last one", async () => {
  const { world, change } = setUp();
  for (const text of ["a", "ab", "abc"]) {
    change(text);
    await vi.advanceTimersByTimeAsync(QUIET_MS / 2);
  }
  expect(world.writes).toBe(0);
  await vi.advanceTimersByTimeAsync(QUIET_MS);
  expect(world).toMatchObject({ writes: 1, disk: "abc" });
  expect(world.statuses.at(-1)).toBe("saved");
});

test("someone who never pauses is saved anyway", async () => {
  const { world, change } = setUp();
  for (let passed = 0; passed <= LONGEST_WAIT_MS; passed += 100) {
    change(String(passed));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(world.writes).toBe(1);
});

test("a change during a save is saved after it, and flush waits for both", async () => {
  const { world, autosave, change } = setUp();
  world.slow = 1000;
  change("one");
  const first = autosave.flush();
  await vi.advanceTimersByTimeAsync(100);
  change("two");
  const second = autosave.flush();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await Promise.all([first, second])).toEqual([true, true]);
  expect(world.disk).toBe("two");
  expect(world.statuses.at(-1)).toBe("saved");
});

test("a failed save is reported, stays in view and is tried again", async () => {
  const { world, autosave, change } = setUp();
  world.problem = "disk full";
  change("important");
  expect(await autosave.flush()).toBe(false);
  expect(world.statuses.at(-1)).toBe("failed");
  await vi.advanceTimersByTimeAsync(RETRY_MS);
  expect(world.statuses.at(-1)).toBe("failed");

  world.problem = null;
  await vi.advanceTimersByTimeAsync(RETRY_MS);
  expect(world.disk).toBe("important");
  expect(world.statuses.at(-1)).toBe("saved");
});

test("nothing is written when nothing has changed", async () => {
  const { world, autosave } = setUp();
  expect(await autosave.flush()).toBe(true);
  expect(world.writes).toBe(0);
});
