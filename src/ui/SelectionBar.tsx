import type { ReactNode } from "react";
import { groupIdOf } from "../board/cards";
import { groupName, notesOf, photosOf } from "../board/groups";
import { describeArrow } from "../canvas/edges";
import type { Group } from "../board/types";
import {
  addSelectionToGroup,
  connectNotes,
  countItems,
  deleteSelection,
  groupSelection,
  removeSelectionFromGroup,
  reverse,
  selectedArrowIds,
  selectedGroupIds,
  selectedItemIds,
  showLarge,
  startEditing,
  toggleCollapsed,
  toggleDirected,
  useApp,
} from "../state/store";
import { Picker } from "./Picker";

/** What can be done with the selection, shown only while something is selected. */
export function SelectionBar() {
  const board = useApp((state) => state.board);
  const selection = useApp((state) => state.selection);
  const isEditing = useApp((state) => state.editing !== null);
  if (isEditing) return null;

  const items = selectedItemIds({ board, selection });
  const arrows = selectedArrowIds({ board, selection });
  const groups = selectedGroupIds({ board, selection });
  if (items.length > 0) return <ItemActions ids={items} groupCount={groups.length} />;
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

/** For notes and photos. */
function ItemActions({ ids, groupCount }: { ids: string[]; groupCount: number }) {
  const board = useApp((state) => state.board);
  const [first, second] = ids;
  const isGrouped = ids.some((id) => groupIdOf(board, id));
  const otherGroups = Object.values(board.groups).filter((group) =>
    ids.some((id) => groupIdOf(board, id) !== group.id),
  );
  const photos = ids.filter((id) => board.photos[id]).length;
  let label = countItems(ids.length - photos, photos);
  if (groupCount > 0) label += groupCount === 1 ? ", 1 group" : `, ${groupCount} groups`;

  return (
    <Bar label={label}>
      {ids.length === 1 && photos === 0 && (
        <button className="button" title="Write in this note (Enter)" onClick={() => startEditing(first!)}>
          Edit
        </button>
      )}
      {ids.length === 1 && photos === 1 && (
        <>
          <button className="button" title="Show it large (V)" onClick={() => showLarge(first!)}>
            View
          </button>
          <button className="button" title="Write a title (Enter)" onClick={() => startEditing(first!)}>
            Title
          </button>
        </>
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
        <Picker
          label="Add to group"
          hint="Add to group…"
          options={otherGroups.map((group) => ({
            value: group.id,
            name: groupName(group),
            detail: countItems(notesOf(board, group.id).length, photosOf(board, group.id).length),
          }))}
          onChoose={addSelectionToGroup}
        />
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
  const hasPhotos = useApp((state) => photosOf(state.board, group.id).length > 0);
  const deleteHint = `The notes ${hasPhotos ? "and photos " : ""}stay (Del)`;
  return (
    <Bar label={groupName(group)} deleteLabel="Delete group" deleteHint={deleteHint}>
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
