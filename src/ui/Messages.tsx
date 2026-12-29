import type { ReactNode } from "react";
import { useApp } from "../state/store";
import { saveNow } from "../storage/session";

/** Things about the notes file that the user must not miss. They stay until they are dealt with. */
export function Messages() {
  const notice = useApp((state) => state.notice);
  const status = useApp((state) => state.saveStatus);
  const dismiss = (
    <button className="button" onClick={() => useApp.setState({ notice: null })}>
      OK
    </button>
  );

  return (
    <>
      {status.kind === "failed" && (
        <Message
          urgent
          action={
            <button className="button" onClick={() => void saveNow()}>
              Try now
            </button>
          }
        >
          <strong>Your latest changes are not saved.</strong> The app keeps trying. {status.message}
        </Message>
      )}
      {status.kind === "saved" && status.backupProblem && (
        <Message>
          Your notes are saved, but no older copy could be kept. {status.backupProblem}
        </Message>
      )}
      {notice?.kind === "restored" && (
        <Message action={dismiss}>
          <strong>Your notes file was {notice.damagedFile ? "damaged" : "missing"}.</strong> The app
          opened a copy from {new Date(notice.copyFrom).toLocaleString()}; newer changes may be
          missing.
          {notice.damagedFile && <> The damaged file is kept: {notice.damagedFile}</>}
        </Message>
      )}
      {notice?.kind === "startedEmpty" && (
        <Message action={dismiss}>
          <strong>Your notes file is damaged and there is no good copy of it.</strong> The app
          started empty. The damaged file is kept: {notice.damagedFile}
        </Message>
      )}
    </>
  );
}

function Message(props: { urgent?: boolean; action?: ReactNode; children: ReactNode }) {
  return (
    <div className={props.urgent ? "message is-urgent" : "message"} role="alert">
      <p>{props.children}</p>
      {props.action}
    </div>
  );
}
