import { useRef, type ReactNode } from "react";
import { useCanvasView } from "../canvas/useCanvasView";
import { addNote, redo, undo, useApp } from "../state/store";
import { useLook } from "../look";
import { useAddFiles } from "../canvas/useFiles";
import { PICTURE_TYPES } from "../storage/photos";
import { changeSettings } from "../storage/session";
import { openHelp } from "./Help";
import { FitIcon, GearIcon, HelpIcon, MoonIcon, PhotoIcon, SunIcon } from "./icons";
import { openSettings } from "./SettingsDialog";

export function Toolbar() {
  const view = useCanvasView();
  return (
    <header className="toolbar" aria-label="Tools" role="toolbar">
      <button
        className="button is-primary"
        title="New note (N)"
        onClick={() => addNote(view.center(), { avoidOthers: true })}
      >
        + New note
      </button>
      <PhotoButton />
      <TravelButton name="Undo" keys="Ctrl+Z" step="past" onClick={undo} />
      <TravelButton name="Redo" keys="Ctrl+Y" step="future" onClick={redo} />
      <span className="spacer" />
      <SaveState />
      <IconButton name="Show everything" keys="Ctrl+0" onClick={view.showAll}>
        <FitIcon />
      </IconButton>
      <LookButton />
      <IconButton name="Settings" onClick={openSettings}>
        <GearIcon />
      </IconButton>
      <IconButton name="Shortcuts" keys="?" onClick={openHelp}>
        <HelpIcon />
      </IconButton>
    </header>
  );
}

/** Opens the window of the system to choose pictures. */
function PhotoButton() {
  const input = useRef<HTMLInputElement>(null);
  const add = useAddFiles();
  return (
    <>
      <IconButton name="Add photos" onClick={() => input.current?.click()}>
        <PhotoIcon />
      </IconButton>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={PICTURE_TYPES}
        aria-label="Picture files"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          // Otherwise the same files could not be chosen a second time.
          event.target.value = "";
          add(files);
        }}
      />
    </>
  );
}

function TravelButton(props: {
  name: string;
  keys: string;
  step: "past" | "future";
  onClick: () => void;
}) {
  const action = useApp((state) => state[props.step].at(-1)?.action);
  return (
    <button
      className="button"
      disabled={!action}
      title={action ? `${props.name}: ${action} (${props.keys})` : `Nothing to ${props.name.toLowerCase()}`}
      onClick={props.onClick}
    >
      {props.name}
    </button>
  );
}

function IconButton(props: {
  name: string;
  keys?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className="icon-button"
      aria-label={props.name}
      title={props.keys ? `${props.name} (${props.keys})` : props.name}
      onClick={props.onClick}
    >
      {props.children}
    </button>
  );
}

/** Its icon and name are the look that a click gives. */
function LookButton() {
  const next = useLook() === "dark" ? "light" : "dark";
  return (
    <IconButton
      name={`Switch to the ${next} look`}
      onClick={() => void changeSettings({ look: next })}
    >
      {next === "dark" ? <MoonIcon /> : <SunIcon />}
    </IconButton>
  );
}

function SaveState() {
  const status = useApp((state) => state.saveStatus);
  const text = { saved: "Saved", saving: "Saving…", failed: "Not saved" }[status.kind];
  return (
    <span className={`save-state is-${status.kind}`} role="status">
      {text}
    </span>
  );
}
