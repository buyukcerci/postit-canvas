import type { Loaded } from "../storage/backend";
import { load } from "../storage/session";

export function CannotOpen({ problem }: { problem: Exclude<Loaded, { status: "ready" }> }) {
  return (
    <main className="app cannot-open" role="alert">
      {problem.status === "newer" ? (
        <>
          <h1>Your notes were saved by a newer version of Postit Canvas</h1>
          <p>
            This version cannot read them, so it leaves them alone. Install the newer version to open
            your notes.
          </p>
        </>
      ) : (
        <>
          <h1>Your notes could not be opened</h1>
          <p>Nothing was changed. Another program may be using the file at the moment.</p>
          <p className="detail">{problem.message}</p>
        </>
      )}
      <p className="detail">{problem.path}</p>
      <button className="button is-primary" onClick={() => void load()}>
        Try again
      </button>
    </main>
  );
}
