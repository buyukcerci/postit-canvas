import {
  Background,
  ConnectionMode,
  Controls,
  ReactFlow,
  useReactFlow,
  useShallow,
  useViewportStore,
  type OnConnectEnd,
  type OnConnectStart,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { cardsOf, itemOf, rectOf } from "../board/cards";
import { nearestSide, noteRect, union } from "../board/geometry";
import { PHOTO_FOOT } from "../board/photos";
import type { Board, Point, Side } from "../board/types";
import { groupBox, groupFrames } from "../board/groups";
import {
  addNote,
  connectNotes,
  drop,
  nudge,
  select,
  showLarge,
  startEditing,
  toggleCollapsed,
  useApp,
} from "../state/store";
import { ArrowEdge } from "./ArrowEdge";
import { createEdgeBuilder, type CanvasEdge } from "./edges";
import { GroupNode } from "./GroupNode";
import { NewArrow, nodeAt, StartSide } from "./NewArrow";
import { NoteNode } from "./NoteNode";
import { createNodeBuilder, type CanvasNode, type DragPositions } from "./nodes";
import { arrowBoxes, createOuterEdgeBuilder, everywhere, findOuterArrows } from "./outerArrows";
import { PhotoNode } from "./PhotoNode";
import { useCanvasView } from "./useCanvasView";
import { useFiles } from "./useFiles";
import { loadViewport, MAX_ZOOM, MIN_ZOOM, saveViewport } from "./viewport";

const nodeTypes = { note: NoteNode, noteGroup: GroupNode, photo: PhotoNode };
const edgeTypes = { arrow: ArrowEdge };
/** What is on the move: where everything is now, and the groups that move as a whole. */
interface Drag {
  positions: DragPositions;
  groups: ReadonlySet<string>;
}
const noDrag: Drag = { positions: new Map(), groups: new Set() };
const multiSelectKeys = ["Control", "Meta", "Shift"];
// The project asks for this link only from commercial users; the credit is in the README.
const proOptions = { hideAttribution: true };

/**
 * React Flow moves notes, photos and groups. For the board, moving a group is moving
 * what is in it. Whole numbers keep the file readable and the frames sharp.
 */
function findDrag(board: Board, moved: Map<string, Point>): Drag {
  const positions = new Map<string, Point>();
  const frames = groupFrames(board);
  for (const [id, to] of moved) {
    const from = frames.get(id);
    if (!from) continue;
    for (const card of cardsOf(board)) {
      if (card.groupId !== id) continue;
      // The card of a note with photos can start left of the note.
      const { x, y } = itemOf(board, card.id)!;
      positions.set(card.id, rounded(x + to.x - from.x, y + to.y - from.y));
    }
  }
  for (const [id, to] of moved) if (itemOf(board, id)) positions.set(id, rounded(to.x, to.y));
  return { positions, groups: new Set([...moved.keys()].filter((id) => board.groups[id])) };
}

function rounded(x: number, y: number): Point {
  return { x: Math.round(x), y: Math.round(y) };
}

function changeSelection(changes: { id: string; selected: boolean }[]): void {
  if (changes.length === 0) return;
  const selection = new Set(useApp.getState().selection);
  for (const { id, selected } of changes) {
    if (selected) selection.add(id);
    else selection.delete(id);
  }
  select(selection);
}

export function Canvas() {
  const board = useApp((state) => state.board);
  const selection = useApp((state) => state.selection);
  const editing = useApp((state) => state.editing);
  const movedGroups = useApp((state) => state.movedGroups);
  const [drag, setDrag] = useState(noDrag);
  const isDragging = useRef(false);
  const [buildNodes] = useState(createNodeBuilder);
  const [buildEdges] = useState(createEdgeBuilder);
  const [buildOuterEdges] = useState(createOuterEdgeBuilder);
  const [startSide, setStartSide] = useState<Side | null>(null);
  // React Flow goes on with the handlers from the start of the drag, and those see only this.
  const draggedSide = useRef<Side | null>(null);
  const [defaultViewport] = useState(loadViewport);
  const { screenToFlowPosition } = useReactFlow();
  const view = useCanvasView();
  const files = useFiles();

  const nodes = useMemo(
    () =>
      buildNodes({ board, selection, editing, dragged: drag.positions, draggedGroups: drag.groups }),
    [buildNodes, board, selection, editing, drag],
  );

  const edges = useMemo(() => buildEdges({ board, selection }), [buildEdges, board, selection]);

  const flowNodes = useMemo(() => [...nodes, everywhere], [nodes]);
  const boxes = useMemo(() => arrowBoxes(nodes, edges), [nodes, edges]);
  const outer = useViewportStore(useShallow((view) => findOuterArrows(boxes, view)));
  const flowEdges = useMemo(
    () => buildOuterEdges(edges, boxes, outer),
    [buildOuterEdges, edges, boxes, outer],
  );

  // Only what is in view is drawn, so a field outside of it could not take the keyboard.
  useEffect(() => {
    if (!editing) return;
    const { board } = useApp.getState();
    const note = board.notes[editing.id];
    if (board.photos[editing.id]) {
      const { x, y, width, height } = rectOf(board, editing.id)!;
      view.bringIntoView({ x, y: y + height - PHOTO_FOOT, width, height: PHOTO_FOOT });
      return;
    }
    const frame = groupFrames(board).get(editing.id);
    // Of a group this is the corner with its name.
    const corner = note ?? frame;
    if (corner) view.bringIntoView(noteRect(corner));
  }, [editing, view]);

  useEffect(() => {
    const { board } = useApp.getState();
    const frames = groupFrames(board);
    const boxes = movedGroups.flatMap((id) => {
      const group = board.groups[id];
      return group ? [groupBox(group, frames.get(id)!)] : [];
    });
    if (boxes.length > 0) view.follow(boxes.reduce(union));
  }, [movedGroups, view]);

  const onNodesChange: OnNodesChange<CanvasNode> = useCallback((changes) => {
    changeSelection(changes.getByType("select"));

    const moved = new Map<string, Point>();
    let dragging = false;
    for (const change of changes.getByType("position")) {
      if (change.position) moved.set(change.id, change.position);
      dragging ||= change.dragging ?? false;
    }
    if (moved.size === 0) return;
    const drag = findDrag(useApp.getState().board, moved);
    if (dragging) {
      isDragging.current = true;
      setDrag(drag);
    } else {
      // Without a drag before it, this is a move with the arrow keys.
      if (isDragging.current) drop(drag.positions, drag.groups);
      else nudge(drag.positions);
      isDragging.current = false;
      setDrag(noDrag);
    }
  }, []);

  const onEdgesChange: OnEdgesChange<CanvasEdge> = useCallback((changes) => {
    changeSelection(changes.getByType("select"));
  }, []);

  const onConnectStart: OnConnectStart = useCallback((event) => {
    const dot = (event.target as Element).closest<HTMLElement>("[data-handlepos]");
    draggedSide.current = (dot?.dataset.handlepos as Side | undefined) ?? null;
    setStartSide(draggedSide.current);
  }, []);

  // The end can be anywhere on a note or photo, so the user does not have to aim at one of the dots.
  const onConnectEnd: OnConnectEnd = useCallback(
    (event, { fromNode }) => {
      const from = draggedSide.current;
      draggedSide.current = null;
      setStartSide(null);
      const { clientX: x, clientY: y } = "changedTouches" in event ? event.changedTouches[0]! : event;
      const id = nodeAt({ x, y });
      if (!fromNode || !id) return;
      const rect = rectOf(useApp.getState().board, id);
      const to = rect ? nearestSide(rect, screenToFlowPosition({ x, y })) : null;
      connectNotes(fromNode.id, id, { from, to });
    },
    [screenToFlowPosition],
  );

  const onDoubleClick = (event: MouseEvent) => {
    if (!(event.target as Element).classList.contains("react-flow__pane")) return;
    addNote(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  return (
    <div
      className={startSide ? "canvas is-connecting" : "canvas"}
      onDoubleClick={onDoubleClick}
      {...files}
    >
      <StartSide value={startSide}>
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          connectionMode={ConnectionMode.Loose}
          connectionLineComponent={NewArrow}
          connectionRadius={0}
          connectOnClick={false}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          // React Flow leaves a selected note as it is, together with all the others.
          onNodeClick={(event, node) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            const { selection } = useApp.getState();
            if (selection.size > 1 && selection.has(node.id)) select([node.id]);
          }}
          onNodeDoubleClick={(event, node) => {
            if (useApp.getState().editing?.id === node.id) return;
            const target = event.target as Element;
            if (target.closest("button")) return;
            if (node.type === "photo" && target.closest(".photo-picture")) {
              showLarge(node.id);
              return;
            }
            if (node.type === "noteGroup" && node.data.group.collapsed) {
              toggleCollapsed(node.id);
              return;
            }
            const field = target.closest(".note-tags")
              ? "tags"
              : target.closest(".note-body")
                ? "body"
                : "title";
            startEditing(node.id, field);
          }}
          onMoveEnd={(_event, viewport) => saveViewport(viewport)}
          defaultViewport={defaultViewport}
          // Dragging many notes and writing stay smooth with a thousand notes. See "npm run measure".
          onlyRenderVisibleElements
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          elevateNodesOnSelect={false}
          zoomOnDoubleClick={false}
          deleteKeyCode={null}
          multiSelectionKeyCode={multiSelectKeys}
          proOptions={proOptions}
        >
          <Background gap={24} size={2} />
          <Controls showInteractive={false} showFitView={false} position="bottom-right" />
        </ReactFlow>
      </StartSide>
      {nodes.length === 0 && (
        <p className="empty-hint">
          Double-click anywhere to add your first note, or press <kbd>N</kbd>
          <br />
          Drag pictures here to add photos
        </p>
      )}
    </div>
  );
}
