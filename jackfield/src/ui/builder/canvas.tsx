"use client";
import { canPatch, edgeId, portsOf, type Flow, type FlowEdge, type Kind, type Signal } from "@/core/flow";
import {
  Background, BackgroundVariant, ConnectionMode, Panel, Position, ReactFlow, useReactFlow,
  type Connection, type ConnectionLineComponentProps, type Edge, type EdgeProps, type FinalConnectionState, type Node, type NodeChangeset,
} from "@xyflow/react";
import { useContext, useMemo, useRef, useState } from "react";
import { Button, Icon, JackArt } from "../bits";
import { Cable } from "../cable";
import { KIND_NAME, nodeTypes, RackContext } from "../modules";
import { cablePath, type End } from "../patch";
import { newNode } from "./palette";

export const FIT = { padding: { x: "40px", y: "56px" }, maxZoom: 1.1 } as const;
const DIRECTION: Record<Position, [number, number]> = { [Position.Left]: [-1, 0], [Position.Right]: [1, 0], [Position.Top]: [0, -1], [Position.Bottom]: [0, 1] };
/* React Flow reports the outer edge of a handle. The plug sits in its middle, 12px back. */
const end = (x: number, y: number, p: Position): End => { const [dx, dy] = DIRECTION[p]; return { x: x - dx * 12, y: y - dy * 12, dx, dy }; };

const signalOf = (flow: Flow, nodeId: string, port: string | null | undefined): Signal => {
  const n = flow.nodes.find((x) => x.id === nodeId);
  return (n && [...portsOf(n).out, ...portsOf(n).in].find((p) => p.id === port)?.signal) ?? "flow";
};

function PatchCable({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, sourceHandleId, interactionWidth }: EdgeProps) {
  const { flow, view } = useContext(RackContext);
  const signal = signalOf(flow, source, sourceHandleId);
  const a = end(sourceX, sourceY, sourcePosition);
  const b = end(targetX, targetY, targetPosition);
  const run = view?.nodes[target];
  const resource = signal !== "flow";
  const node = flow.nodes.find((n) => n.id === source);
  const busy = view?.status === "running" && (resource
    ? run?.status === "running" && (node?.kind === "model" ? node.config.model === run.model : view.steps.some((s) => s.node === target && s.status === "running" && (s.kind === signal || (s.kind === "tool" && node?.kind === "tools" && node.config.tools.some((t) => t.name === s.title)))))
    : run?.status === "running" && (view.cables[id] || flow.nodes.find((n) => n.id === source)?.kind === "input"));
  const dim = !!view && view.end !== null && !resource && !view.cables[id] && node?.kind !== "input";
  return (
    <>
      <Cable a={a} b={b} signal={signal} busy={!!busy} dim={dim} />
      <path d={cablePath(a, b)} fill="none" stroke="transparent" strokeWidth={interactionWidth ?? 14} />
    </>
  );
}
const edgeTypes = { cable: PatchCable };

function CableInHand({ fromNode, fromHandle, fromX, fromY, toX, toY, fromPosition }: ConnectionLineComponentProps) {
  const { flow } = useContext(RackContext);
  const [dx, dy] = DIRECTION[fromPosition];
  return <Cable a={{ x: fromX, y: fromY, dx, dy }} b={{ x: toX, y: toY, dx: 0, dy: 0 }} signal={signalOf(flow, fromNode.id, fromHandle.id)} loose />;
}

const toPatch = (c: Connection | Edge): Omit<FlowEdge, "id"> => ({ source: c.source, sourcePort: c.sourceHandle ?? "", target: c.target, targetPort: c.targetHandle ?? "" });

type Drop = { x: number; y: number; nodeId: string; port: string; type: "source" | "target"; kinds: Kind[] };
type Props = {
  flow: Flow;
  selected: string | null;
  locked: boolean;
  onSelect: (id: string | null) => void;
  onEdit: (change: (flow: Flow) => Flow, key?: string) => void;
};

export function Canvas({ flow, selected, locked, onSelect, onEdit }: Props) {
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const [cut, setCut] = useState<string[]>([]);
  const [drop, setDrop] = useState<Drop | null>(null);
  const moving = useRef<Edge | null>(null);
  const [drag, setDrag] = useState(0);

  const nodes = useMemo<Node[]>(() => flow.nodes.map((n) => ({
    id: n.id, type: n.kind, position: n.position, data: {}, selected: n.id === selected, measured: sizes[n.id], ariaLabel: `${KIND_NAME[n.kind]}: ${n.label}`,
  })), [flow.nodes, selected, sizes]);
  const edges = useMemo<Edge[]>(() => flow.edges.map((e) => ({
    id: e.id, type: "cable", source: e.source, sourceHandle: e.sourcePort, target: e.target, targetHandle: e.targetPort, zIndex: 1500, selected: cut.includes(e.id),
    className: signalOf(flow, e.source, e.sourcePort) === "flow" ? "runs-across" : "runs-up",
    ariaLabel: `Cable from ${flow.nodes.find((n) => n.id === e.source)?.label} to ${flow.nodes.find((n) => n.id === e.target)?.label}. Press Delete to unplug`,
  })), [flow, cut]);

  const onNodesChange = (changes: NodeChangeset) => {
    const moved = new Map<string, { x: number; y: number }>();
    for (const c of changes) {
      if (c.type === "dimensions" && c.dimensions) { const { width, height } = c.dimensions; setSizes((s) => ({ ...s, [c.id]: { width, height } })); }
      if (c.type === "position" && c.position) moved.set(c.id, { x: Math.round(c.position.x), y: Math.round(c.position.y) });
      if (c.type === "select" && c.selected) { onSelect(c.id); setCut([]); }
    }
    if (moved.size) onEdit((f) => ({ ...f, nodes: f.nodes.map((n) => (moved.has(n.id) ? { ...n, position: moved.get(n.id)! } : n)) }), `move ${drag}`);
  };

  const plug = (f: Flow, c: Omit<FlowEdge, "id">, at = f.edges.length): Flow =>
    canPatch(f, c) ? { ...f, edges: f.edges.toSpliced(at, 0, { id: edgeId(c), ...c }) } : f;
  const without = (f: Flow, id: string): Flow => ({ ...f, edges: f.edges.filter((e) => e.id !== id) });

  /** A cable let go over bare rack: offer the modules that could take its other end. */
  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.isValid || state.toHandle || moving.current || !state.fromHandle || locked) return;
    const point = "changedTouches" in event ? event.changedTouches[0]! : event;
    if (!(event.target as Element).closest?.(".react-flow__pane")) return;
    const { nodeId, id, type } = state.fromHandle;
    const signal = signalOf(flow, nodeId, id);
    const kinds: Kind[] = signal !== "flow" ? (type === "target" ? [signal] : ["agent"]) : type === "source" ? ["agent", "router", "approval", "output"] : ["agent", "router", "approval", ...(flow.nodes.some((n) => n.kind === "input") ? [] : ["input" as const])];
    const next: Drop = { x: point.clientX, y: point.clientY, nodeId, port: id ?? "", type, kinds };
    if (kinds.length === 1) add(next, kinds[0]!); else setDrop(next);
  };
  const add = (d: Drop, kind: Kind) => {
    setDrop(null);
    onEdit((f) => {
      const n = newNode(f, kind, screenToFlowPosition({ x: d.x - 16, y: d.y - 24 }));
      const ports = d.type === "source" ? portsOf(n).in : portsOf(n).out;
      const port = ports.find((p) => p.signal === signalOf(f, d.nodeId, d.port));
      const next = { ...f, nodes: [...f.nodes, n] };
      onSelect(n.id);
      if (!port) return next;
      return plug(next, d.type === "source" ? { source: d.nodeId, sourcePort: d.port, target: n.id, targetPort: port.id } : { source: n.id, sourcePort: port.id, target: d.nodeId, targetPort: d.port });
    });
  };

  const remove = (nodeIds: string[], edgeIds: string[]) => onEdit((f) => ({
    ...f,
    nodes: f.nodes.filter((n) => !nodeIds.includes(n.id)),
    edges: f.edges.filter((e) => !edgeIds.includes(e.id) && !nodeIds.includes(e.source) && !nodeIds.includes(e.target)),
  }));

  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onEdgesChange={(changes) => { for (const c of changes) if (c.type === "select") setCut((x) => (c.selected ? [...x, c.id] : x.filter((id) => id !== c.id))); }}
      onNodeDragStart={() => setDrag((d) => d + 1)}
      onPaneClick={() => { onSelect(null); setCut([]); setDrop(null); }}
      onConnect={(c) => onEdit((f) => plug(f, toPatch(c)))}
      onConnectEnd={onConnectEnd}
      isValidConnection={(c) => canPatch(moving.current ? without(flow, moving.current.id) : flow, toPatch(c as Connection))}
      onReconnectStart={(_, edge) => { moving.current = edge; }}
      onReconnect={(old, c) => onEdit((f) => {
        // Keep the cable's place in line: patch order is fallback order.
        const at = f.edges.findIndex((e) => e.id === old.id);
        const rest = without(f, old.id);
        return canPatch(rest, toPatch(c)) ? plug(rest, toPatch(c), at) : f;
      })}
      onReconnectEnd={(_, edge, __, state) => {
        if (!state.isValid && !state.toHandle) onEdit((f) => without(f, edge.id)); // pulled out and dropped
        moving.current = null;
      }}
      onDelete={(d) => { remove(d.nodes.map((n) => n.id), d.edges.map((e) => e.id)); if (d.nodes.some((n) => n.id === selected)) onSelect(null); setCut([]); }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("application/jackfield")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } }}
      onDrop={(e) => {
        const kind = e.dataTransfer.getData("application/jackfield") as Kind;
        if (!kind || locked) return;
        e.preventDefault();
        const position = screenToFlowPosition({ x: e.clientX - 60, y: e.clientY - 24 });
        onEdit((f) => { const n = newNode(f, kind, position); onSelect(n.id); return { ...f, nodes: [...f.nodes, n] }; });
      }}
      connectionLineComponent={CableInHand}
      connectionMode={ConnectionMode.Strict} connectionRadius={34} reconnectRadius={13}
      nodesDraggable={!locked} nodesConnectable={!locked} edgesReconnectable={!locked} deleteKeyCode={locked ? null : ["Delete", "Backspace"]}
      elevateNodesOnSelect={false} multiSelectionKeyCode={null} selectionKeyCode={null}
      fitView fitViewOptions={FIT} minZoom={0.2} maxZoom={1.8}
      proOptions={{ hideAttribution: false }}
    >
      <Background variant={BackgroundVariant.Dots} gap={26} size={2.4} color="var(--well-line)" />
      <Panel position="bottom-left" className="flex gap-1">
        <Button className="btn-icon" aria-label="Zoom out" onClick={() => zoomOut({ duration: 150 })}><Icon name="minus" /></Button>
        <Button className="btn-icon" aria-label="Zoom in" onClick={() => zoomIn({ duration: 150 })}><Icon name="plus" /></Button>
        <Button className="btn-icon" aria-label="Fit the patch on screen" onClick={() => fitView({ ...FIT, duration: 250 })}><Icon name="fit" /></Button>
      </Panel>
      {drop && (
        <div className="faceplate fixed z-50 w-48 p-2 shadow-(--drop)" style={{ left: Math.min(drop.x, innerWidth - 210), top: Math.min(drop.y, innerHeight - 220) }}>
          <p className="px-2 pb-1 text-[13px] text-ink-2">Plug into a new</p>
          {drop.kinds.map((k, i) => (
            <button key={k} type="button" autoFocus={i === 0} onClick={() => add(drop, k)} onKeyDown={(e) => e.key === "Escape" && setDrop(null)} className="flex w-full items-center gap-2 rounded-[2px] px-2 py-1.5 text-left text-sm font-medium hover:bg-plate-2"><JackArt signal="flow" size={14} />{KIND_NAME[k]}</button>
          ))}
        </div>
      )}
    </ReactFlow>
  );
}


