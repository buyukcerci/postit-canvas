import type { Look } from "../look";
import type { Backend, Loaded } from "../storage/backend";
import type { BoardFile } from "../storage/boardFile";

/** A notes file in memory that can be told to fail. */
export function fakeBackend(loaded: Loaded = { status: "ready", board: null, notice: null }) {
  let mayClose: () => Promise<boolean> = async () => true;
  const fake = {
    loaded,
    file: null as BoardFile | null,
    saves: 0,
    problem: null as string | null,
    closed: false,
    async load() {
      return fake.loaded;
    },
    async save(board: BoardFile) {
      if (fake.problem) throw fake.problem;
      fake.saves++;
      fake.file = structuredClone(board);
      return { backupProblem: null };
    },
    look: null as Look | null,
    async setLook(look: Look) {
      if (fake.problem) throw fake.problem;
      fake.look = look;
    },
    async onClose(ask: () => Promise<boolean>) {
      mayClose = ask;
    },
    async closeNow() {
      fake.closed = true;
    },
    /** What the X of the window does. */
    async clickClose() {
      if (await mayClose()) fake.closed = true;
    },
  };
  return fake satisfies Backend;
}
