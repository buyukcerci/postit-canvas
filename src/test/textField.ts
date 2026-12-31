import { EditorView } from "@codemirror/view";

/** The text field of the open note, with the names that a normal text field has. */
export function textField() {
  const host = document.querySelector<HTMLElement>('[data-field="body"]')!;
  const view = EditorView.findFromDOM(host.shadowRoot!.querySelector<HTMLElement>(".cm-editor")!)!;
  return {
    host,
    view,
    /** What takes the events of the keyboard and the mouse. */
    content: view.contentDOM,
    get value() {
      return view.state.doc.toString();
    },
    get selectionStart() {
      return view.state.selection.main.from;
    },
    get selectionEnd() {
      return view.state.selection.main.to;
    },
    setSelectionRange(anchor: number, head: number) {
      view.dispatch({ selection: { anchor, head } });
    },
  };
}
