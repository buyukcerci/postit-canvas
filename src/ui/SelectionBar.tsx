import type { ReactNode } from "react";
import { groupName } from "../board/groups";
import { describeArrow } from "../canvas/edges";
import type { Group } from "../board/types";
import {
  addSelectionToGroup,
  connectNotes,
  deleteSelection,
  groupSelection,
  removeSelectionFromGroup,
  reverse,
  selectedArrowIds,
  selectedGroupIds,
  selectedNoteIds,
  startEditing,
  toggleCollapsed,
  toggleDirected,
  useApp,
} from "../state/store";

/** What can be done with the selection, shown only while something is selected. */
export function SelectionBar() {
  const board = useApp((state) => state.board);
  const selection = useApp((state) => state.selection);
  const isEditing = useApp((state) => state.editing !== null);
  if (isEditing) return null;

  const notes = selectedNoteIds({ board, selection });
  const arrows = selectedArrowIds({ board, selection });
  const groups = selectedGroupIds({ board, selection });
  if (notes.length > 0) return <NoteActions ids={notes} groupCount={groups.length} />;
  if (groups.length === 1) return <GroupActions group={board.groups[groups[0]!]!} />;
  if (groups.length > 1) return <Bar label={`${groups.length} groups`} deleteLabel="Delete groups" />;
  if (arrows.length === 0) return null;

  const [id] = arrows;
  const arrow = arrows.length === 1 && board.arrows[id!];
  if (!arrow) return <Bar label={`${arrows.length} arrows`} />;
  return (
    <Bar label={describeArrow(board, arrow)}>
      <button className="button" title="Switch (D)" onClick={() => toggleDirected(arrow.id)}>
        {arrow.directed ? "Make undirected" : "Make directed"}
      </button>
      {arrow.directed && (
        <button className="button" title="Reverse (R)" onClick={() => reverse(arrow.id)}>
          Reverse
        </button>
      )}
    </Bar>
  );
}

function NoteActions({ ids, groupCount }: { ids: string[]; groupCount: number }) {
  const board = useApp((state) => state.board);
  const [first, second] = ids;
  const isGrouped = ids.some((id) => board.notes[id]!.groupId);
  const otherGroups = Object.values(board.groups).filter((group) =>
    ids.some((id) => board.notes[id]!.groupId !== group.id),
  );
  let label = ids.length === 1 ? "1 note" : `${ids.length} notes`;
  if (groupCount > 0) label += groupCount === 1 ? ", 1 group" : `, ${groupCount} groups`;

  return (
    <Bar label={label}>
      {ids.length === 1 && (
        <button className="button" title="Write in this note (Enter)" onClick={() => startEditing(first!)}>
          Edit
        </button>
      )}
      {ids.length === 2 && (
        <button className="button" title="Draw an arrow (L)" onClick={() => connectNotes(first!, second!)}>
          Connect
        </button>
      )}
      <button className="button" title="Make a new group (Ctrl+G)" onClick={groupSelection}>
        Group
      </button>
      {otherGroups.length > 0 && (
        <select
          className="button"
          aria-label="Add to group"
          value=""
          onChange={(event) => addSelectionToGroup(event.target.value)}
        >
          <option value="" disabled hidden>
            Add to group…
          </option>
          {otherGroups.map((group) => (
            <option key={group.id} value={group.id}>
              {groupName(group)}
            </option>
          ))}
        </select>
      )}
      {isGrouped && (
        <button
          className="button"
          title="Take out of the group (Ctrl+Shift+G)"
          onClick={removeSelectionFromGroup}
        >
          Remove from group
        </button>
      )}
    </Bar>
  );
}

function GroupActions({ group }: { group: Group }) {
  return (
    <Bar label={groupName(group)} deleteLabel="Delete group" deleteHint="The notes stay (Del)">
      <button className="button" title="Rename (Enter)" onClick={() => startEditing(group.id)}>
        Rename
      </button>
      <button
        className="button"
        title={`${group.collapsed ? "Expand" : "Collapse"} (C)`}
        onClick={() => toggleCollapsed(group.id)}
      >
        {group.collapsed ? "Expand" : "Collapse"}
      </button>
    </Bar>
  );
}

function Bar(props: {
  label: string;
  deleteLabel?: string;
  deleteHint?: string;
  children?: ReactNode;
}) {
  const { label, children, deleteLabel = "Delete", deleteHint = "Delete (Del)" } = props;
  return (
    <div className="selection-bar" role="toolbar" aria-label="Selection">
      <span className="selection-label" title={label}>
        {label}
      </span>
      {children}
      <button className="button is-danger" title={deleteHint} onClick={deleteSelection}>
        {deleteLabel}
      </button>
    </div>
  );
}
