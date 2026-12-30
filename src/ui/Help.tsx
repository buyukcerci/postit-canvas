import { formats, mouseTips, shortcuts } from "./useShortcuts";

const ID = "help";

export function openHelp(): void {
  const dialog = document.querySelector<HTMLDialogElement>(`#${ID}`);
  dialog?.showModal();
  // The button at the end has the focus, and the list is longer than most windows.
  dialog?.scrollTo?.(0, 0);
}

export function Help() {
  return (
    <dialog
      id={ID}
      className="help"
      aria-label="Shortcuts"
      onClick={(event) => {
        // A click outside the content lands on the dialog itself.
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="help-content">
        <h2>Keyboard</h2>
        <Rows rows={shortcuts} />
        <h2>Formatted text</h2>
        <Rows rows={formats} />
        <h2>Mouse</h2>
        <Rows rows={mouseTips} />
        <form method="dialog">
          <button className="button" autoFocus>
            Close
          </button>
        </form>
      </div>
    </dialog>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl>
      {rows.map(([how, what]) => (
        <div key={how}>
          <dt>{how}</dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}
