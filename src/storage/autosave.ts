export type SaveStatus =
  | { kind: "saved"; backupProblem: string | null }
  | { kind: "saving" }
  | { kind: "failed"; message: string };

interface Options<T> {
  /** The current content. A new object means that something has changed. */
  read: () => T;
  write: (content: T) => Promise<{ backupProblem: string | null }>;
  onStatus: (status: SaveStatus) => void;
}

/** A save starts this long after the last change ... */
export const QUIET_MS = 400;
/** ... but during steady work at the latest this long after the first one. */
export const LONGEST_WAIT_MS = 2000;
export const RETRY_MS = 5000;

export interface Autosave {
  /** To be called after every change. */
  changed(): void;
  /** Saves what is not saved yet. True when everything is on the disk. */
  flush(): Promise<boolean>;
  /** Ends the planned saves, when another board takes the place of this one. */
  stop(): void;
}

export function createAutosave<T>({ read, write, onStatus }: Options<T>): Autosave {
  let saved = read();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let firstChange: number | null = null;
  let running: Promise<boolean> | null = null;
  let failed = false;

  const report = (status: SaveStatus) => {
    // A failure stays in view until a save has worked, also while trying again.
    if (failed && status.kind === "saving") return;
    failed = status.kind === "failed";
    onStatus(status);
  };

  const plan = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), delay);
  };

  const saveOnce = async (): Promise<boolean> => {
    const content = read();
    firstChange = null;
    report({ kind: "saving" });
    try {
      const { backupProblem } = await write(content);
      saved = content;
      failed = false;
      report(read() === saved ? { kind: "saved", backupProblem } : { kind: "saving" });
      return true;
    } catch (error) {
      report({ kind: "failed", message: String(error instanceof Error ? error.message : error) });
      plan(RETRY_MS);
      return false;
    }
  };

  const flush = async (): Promise<boolean> => {
    clearTimeout(timer);
    // One save at a time: two at once could finish in the wrong order.
    while (running) await running;
    if (read() === saved) return true;
    running = saveOnce();
    const ok = await running;
    running = null;
    if (!ok) return false;
    // Something was changed during the save.
    return read() === saved ? true : flush();
  };

  return {
    changed() {
      if (read() === saved && !running) {
        // For example an undo back to what is on the disk.
        clearTimeout(timer);
        firstChange = null;
        report({ kind: "saved", backupProblem: null });
        return;
      }
      report({ kind: "saving" });
      const now = Date.now();
      firstChange ??= now;
      plan(Math.max(0, Math.min(QUIET_MS, firstChange + LONGEST_WAIT_MS - now)));
    },
    flush,
    stop: () => clearTimeout(timer),
  };
}
