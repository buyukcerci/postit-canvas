import type { NodeProps } from "@xyflow/react";
import { memo, useEffect, useRef } from "react";
import { groupName } from "../board/groups";
import type { Group } from "../board/types";
import { renameGroup, stopEditing, toggleCollapsed } from "../state/store";
import { Anchor } from "./Anchor";
import { CoveredArrows } from "./CoveredArrows";
import type { GroupNodeType } from "./nodes";

export const GroupNode = memo(function GroupNode(props: NodeProps<GroupNodeType>) {
  const { group, count, renaming, isTarget } = props.data;
  const classes = ["group", group.collapsed && "is-collapsed", isTarget && "is-target"];
  return (
    <>
      <section className={classes.filter(Boolean).join(" ")}>
        {group.collapsed && <Anchor />}
        <header className="group-header" style={{ pointerEvents: "all" }}>
          <button
            className="group-toggle nodrag"
            aria-expanded={!group.collapsed}
            aria-label={`${group.collapsed ? "Expand" : "Collapse"} ${groupName(group)}`}
            title={group.collapsed ? "Expand" : "Collapse"}
            onClick={(event) => {
              event.stopPropagation();
              toggleCollapsed(group.id);
            }}
          >
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d={group.collapsed ? "M4 2l4 4-4 4" : "M2 4l4 4 4-4"} />
            </svg>
          </button>
          {renaming ? (
            <NameInput group={group} />
          ) : (
            <h3 title={groupName(group)}>{groupName(group)}</h3>
          )}
          <span className="group-count">{count}</span>
        </header>
      </section>
      <CoveredArrows {...props} />
    </>
  );
});

function NameInput({ group }: { group: Group }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []);

  return (
    <input
      ref={input}
      className="group-name nodrag nopan"
      aria-label="Name of the group"
      placeholder="Name of the group"
      value={group.name}
      onChange={(event) => renameGroup(group.id, event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key !== "Enter" && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        const node = event.currentTarget.closest<HTMLElement>(".react-flow__node");
        stopEditing();
        node?.focus({ preventScroll: true });
      }}
    />
  );
}
