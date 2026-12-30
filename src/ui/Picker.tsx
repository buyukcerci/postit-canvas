import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { searchKey } from "../board/text";
import { CheckIcon, DownIcon } from "./icons";

export interface PickerOption<Value extends string> {
  value: Value;
  name: string;
  /** Shown behind the name, more quietly. */
  detail?: string;
}

/** Letters typed with shorter pauses than this are the start of one name. */
const TYPING_PAUSE_MS = 800;
const MARGIN = 8;
const GAP = 6;
const MAX_HEIGHT = 300;

/**
 * A button that opens a list to choose from, instead of the one that the system draws.
 * The keyboard stays on the button, and screen readers are told which entry is active.
 */
export function Picker<Value extends string>(props: {
  label: string;
  options: PickerOption<Value>[];
  /** The present choice. Without one the button shows the hint. */
  value?: Value;
  hint?: string;
  onChoose: (value: Value) => void;
}) {
  const { label, options, value, hint, onChoose } = props;
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState<number | null>(null);
  const typed = useRef({ text: "", at: 0 });
  /** The key that has opened the list. As long as it is held it does nothing else. */
  const openedBy = useRef<string | null>(null);
  const isOpen = active !== null;
  const last = options.length - 1;
  const current = isOpen ? Math.min(active, last) : 0;
  const close = () => setActive(null);

  const open = () => {
    typed.current = { text: "", at: 0 };
    button.current?.focus();
    setActive(Math.max(0, options.findIndex((option) => option.value === value)));
  };

  const choose = (index: number) => {
    close();
    onChoose(options[index]!.value);
  };

  /** Goes to the name that starts with the typed text. One letter again and again goes through its names. */
  const jump = (letter: string) => {
    const now = Date.now();
    const isNew = now - typed.current.at > TYPING_PAUSE_MS;
    const text = (isNew ? "" : typed.current.text) + searchKey(letter);
    typed.current = { text, at: now };
    const isRepeated = [...text].every((char) => char === text[0]);
    const wanted = isRepeated ? text[0]! : text;
    const first = isRepeated && text.length > 1 ? current + 1 : isNew ? 0 : current;
    const order = options.map((_, index) => (first + index) % options.length);
    const found = order.find((index) => searchKey(options[index]!.name).startsWith(wanted));
    if (found !== undefined) setActive(found);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    const presses = ["Enter", " "].includes(key);
    const opens = presses || ["ArrowDown", "ArrowUp"].includes(key);
    if (event.repeat && (presses || key === openedBy.current)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    openedBy.current = isOpen ? null : key;
    if (!isOpen) {
      if (!opens || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      return open();
    }
    // Nothing of this is meant for the canvas or for the window around the list.
    event.stopPropagation();
    if (key === "Tab") return close();
    if (event.altKey && key.startsWith("F")) return;
    event.preventDefault();
    const isTyping = typed.current.text !== "" && Date.now() - typed.current.at < TYPING_PAUSE_MS;
    if (key === "Escape") close();
    else if (key === "Enter" || (key === " " && !isTyping)) choose(current);
    else if (key === "ArrowDown") setActive(Math.min(current + 1, last));
    else if (key === "ArrowUp") setActive(Math.max(current - 1, 0));
    else if (key === "Home") setActive(0);
    else if (key === "End") setActive(last);
    else if (key.length === 1 && !event.ctrlKey && !event.metaKey) jump(key);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="button picker"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? id : undefined}
        aria-activedescendant={isOpen ? `${id}-${current}` : undefined}
        onClick={isOpen ? close : open}
        onKeyDown={onKeyDown}
        onBlur={close}
      >
        <span className="is-cut">{options.find((option) => option.value === value)?.name ?? hint}</span>
        <DownIcon />
      </button>
      {isOpen && (
        <List
          id={id}
          label={label}
          options={options}
          value={value}
          active={current}
          button={button.current!}
          onHover={setActive}
          onChoose={choose}
          onClose={close}
        />
      )}
    </>
  );
}

function List(props: {
  id: string;
  label: string;
  options: PickerOption<string>[];
  value: string | undefined;
  active: number;
  button: HTMLElement;
  onHover: (index: number) => void;
  onChoose: (index: number) => void;
  onClose: () => void;
}) {
  const { id, options, active, button, onClose } = props;
  const outside = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // As a popover it lies above everything, and nothing around the button can cut it off.
  useLayoutEffect(() => {
    outside.current!.showPopover?.();
    const { style, offsetWidth, offsetHeight } = list.current!;
    const place = button.getBoundingClientRect();
    const below = innerHeight - place.bottom - GAP - MARGIN;
    // Not over the other buttons of a bar.
    const top = (button.closest('[role="toolbar"]') ?? button).getBoundingClientRect().top;
    const above = top - GAP - MARGIN;
    const isBelow = below >= Math.min(offsetHeight, MAX_HEIGHT) || below >= above;
    style.maxHeight = `${Math.min(MAX_HEIGHT, isBelow ? below : above)}px`;
    if (isBelow) style.top = `${place.bottom + GAP}px`;
    else style.bottom = `${innerHeight - top + GAP}px`;
    style.minWidth = `${place.width}px`;
    const width = Math.max(offsetWidth, place.width);
    style.left = `${Math.max(MARGIN, Math.min(place.left, innerWidth - MARGIN - width))}px`;
  }, [button]);

  // Only the list may scroll. scrollIntoView could also move what is around it.
  useLayoutEffect(() => {
    const box = list.current!;
    const { offsetTop: top, offsetHeight: height } = box.children[active] as HTMLElement;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + height > box.scrollTop + box.clientHeight) box.scrollTop = top + height - box.clientHeight;
  }, [active]);

  // The list would stay where the button was.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onMove = (event: Event) => {
      if (event.target !== list.current) close.current();
    };
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, { capture: true });
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, { capture: true });
    };
  }, []);

  return (
    <div
      ref={outside}
      className="picker-outside"
      popover="manual"
      // The keyboard stays on the button.
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ul ref={list} id={id} className="picker-list" role="listbox" aria-label={props.label}>
        {options.map(({ value, name, detail }, index) => (
          <li
            key={value}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            aria-current={value === props.value || undefined}
            onMouseMove={() => index !== active && props.onHover(index)}
            onClick={() => props.onChoose(index)}
          >
            <span className="is-cut" title={name}>
              {name}
            </span>
            {detail && " "}
            {detail && <span className="count">{detail}</span>}
            {value === props.value && <CheckIcon />}
          </li>
        ))}
      </ul>
    </div>
  );
}
