import {
  Background,
  ConnectionLineType,
  ConnectionMode,
  Controls,
  ReactFlow,
  useReactFlow,
  type OnConnectEnd,
  type OnEdgesChange,
  type OnNodesChange,
} from "@xyflow/react";
import { useCallback, useMemo, useRef, useState, type MouseEvent } from "react";
import type { Point } from "../board/types";
import { addNote, connectNotes, moveTo, select, startEditing, useApp } from "../state/store";
import { ArrowEdge } from "./ArrowEdge";
import { createEdgeBuilder, type CanvasEdge } from "./edges";
import { NoteNode } from "./NoteNode";
import { createNodeBuilder, type CanvasNode, type DragPositions } from "./nodes";
import { loadViewport, saveViewport } from "./viewport";

const nodeTypes = { note: NoteNode };
const edgeTypes = { arrow: ArrowEdge };
const noDrag: DragPositions = new Map();
const multiSelectKeys = ["Control", "Meta", "Shift"];
// The project asks for this link only from commercial users; the credit is in the README.
const proOptions = { hideAttribution: true };

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2;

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
  const [dragged, setDragged] = useState(noDrag);
  const isDragging = useRef(false);
  const [buildNodes] = useState(createNodeBuilder);
  const [buildEdges] = useState(createEdgeBuilder);
  const [connecting, setConnecting] = useState(false);
  const [defaultViewport] = useState(loadViewport);
  const { screenToFlowPosition } = useReactFlow();

  const nodes = useMemo(
    () => buildNodes({ board, selection, editing, dragged }),
    [buildNodes, board, selection, editing, dragged],
  );

  const edges = useMemo(() => buildEdges({ board, selection }), [buildEdges, board, selection]);

  const onNodesChange: OnNodesChange<CanvasNode> = useCallback((changes) => {
    const positions = new Map<string, Point>();
    let dragging = false;
    for (const change of changes.toArray()) {
      if (change.type === "position" && change.position) {
        positions.set(change.id, change.position);
        dragging ||= change.dragging ?? false;
      }
    }
    changeSelection(changes.getByType("select"));
    if (positions.size === 0) return;
    if (dragging) {
      isDragging.current = true;
      setDragged(positions);
    } else {
      // Without a drag before it, this is a move with the arrow keys.
      moveTo(positions, isDragging.current ? "mouse" : "keyboard");
      isDragging.current = false;
      setDragged(noDrag);
    }
  }, []);

  const onEdgesChange: OnEdgesChange<CanvasEdge> = useCallback((changes) => {
    changeSelection(changes.getByType("select"));
  }, []);

  // The end can be anywhere on a note, so the user does not have to aim at one of the dots.
  const onConnectEnd: OnConnectEnd = useCallback((event, { fromNode }) => {
    setConnecting(false);
    const { clientX, clientY } = "changedTouches" in event ? event.changedTouches[0]! : event;
    const target = document.elementFromPoint(clientX, clientY)?.closest("[data-id].react-flow__node");
    const id = target?.getAttribute("data-id");
    if (fromNode && id) connectNotes(fromNode.id, id);
  }, []);

  const onDoubleClick = (event: MouseEvent) => {
    if (!(event.target as Element).classList.contains("react-flow__pane")) return;
    addNote(screenToFlowPosition({ x: event.clientX, y: event.clientY }));
  };

  return (
    <div className={connecting ? "canvas is-connecting" : "canvas"} onDoubleClick={onDoubleClick}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        connectionMode={ConnectionMode.Loose}
        connectionLineType={ConnectionLineType.Straight}
        connectionRadius={0}
        connectOnClick={false}
        onConnectStart={() => setConnecting(true)}
        onConnectEnd={onConnectEnd}
        onNodeDoubleClick={(event, node) => {
          if (useApp.getState().editing?.id === node.id) return;
          const target = event.target as Element;
          const field = target.closest(".note-tags")
            ? "tags"
            : target.closest(".note-body")
              ? "body"
              : "title";
          startEditing(node.id, field);
        }}
        onMoveEnd={(_event, viewport) => saveViewport(viewport)}
        defaultViewport={defaultViewport}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        zoomOnDoubleClick={false}
        deleteKeyCode={null}
        multiSelectionKeyCode={multiSelectKeys}
        forceColorMode="light"
        proOptions={proOptions}
      >
        <Background gap={28} size={1.5} />
        <Controls showInteractive={false} showFitView={false} position="bottom-right" />
      </ReactFlow>
      {nodes.length === 0 && (
        <p className="empty-hint">
          Double-click anywhere to add your first note, or press <kbd>N</kbd>
        </p>
      )}
    </div>
  );
}
