import type { Coord, TransportSegment } from "@/lib/game/types";

type GraphEdge = {
  to: string;
  cost: number;
  path: Coord[];
};

type Projection = {
  point: Coord;
  segmentId: string;
  segmentIndex: number;
  fromNodeId: string;
  toNodeId: string;
  distance: number;
};

function key(coord: Coord) {
  return `${coord.x},${coord.y}`;
}

function distance(a: Coord, b: Coord) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function sameCoord(a: Coord, b: Coord) {
  return Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001;
}

function dedupePath(path: Coord[]) {
  return path.filter((coord, index) => index === 0 || !sameCoord(coord, path[index - 1]));
}

function projectToSegment(point: Coord, start: Coord, end: Coord) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return { point: start, distance: distance(point, start) };
  }

  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  const projected = {
    x: start.x + dx * t,
    y: start.y + dy * t,
  };

  return { point: projected, distance: distance(point, projected) };
}

function pushEdge(graph: Map<string, GraphEdge[]>, from: string, edge: GraphEdge) {
  graph.set(from, [...(graph.get(from) ?? []), edge]);
}

function nearestProjection(segments: TransportSegment[], coord: Coord): Projection | null {
  let best: Projection | null = null;

  for (const segment of segments) {
    for (let index = 1; index < segment.controlPoints.length; index += 1) {
      const from = segment.controlPoints[index - 1];
      const to = segment.controlPoints[index];
      const fromNodeId = segment.nodeIds[index - 1];
      const toNodeId = segment.nodeIds[index];

      if (!fromNodeId || !toNodeId) {
        continue;
      }

      const projected = projectToSegment(coord, from, to);
      if (!best || projected.distance < best.distance) {
        best = {
          point: projected.point,
          segmentId: segment.id,
          segmentIndex: index,
          fromNodeId,
          toNodeId,
          distance: projected.distance,
        };
      }
    }
  }

  return best;
}

function reconstruct(cameFrom: Map<string, { previous: string; path: Coord[] }>, current: string) {
  const chunks: Coord[][] = [];
  let walk = current;

  while (cameFrom.has(walk)) {
    const entry = cameFrom.get(walk)!;
    chunks.unshift(entry.path);
    walk = entry.previous;
  }

  return dedupePath(chunks.flat());
}

export function findTransportPath(segments: TransportSegment[], start: Coord, goal: Coord) {
  const usableSegments = segments.filter((segment) => segment.mode === "road" && segment.controlPoints.length > 1);
  if (usableSegments.length === 0) {
    return null;
  }

  const graph = new Map<string, GraphEdge[]>();
  const nodeCoords = new Map<string, Coord>();

  for (const segment of usableSegments) {
    segment.controlPoints.forEach((point, index) => {
      const nodeId = segment.nodeIds[index];
      if (nodeId) {
        nodeCoords.set(nodeId, point);
      }
    });

    for (let index = 1; index < segment.controlPoints.length; index += 1) {
      const fromNodeId = segment.nodeIds[index - 1];
      const toNodeId = segment.nodeIds[index];
      const from = segment.controlPoints[index - 1];
      const to = segment.controlPoints[index];

      if (!fromNodeId || !toNodeId) {
        continue;
      }

      pushEdge(graph, fromNodeId, { to: toNodeId, cost: distance(from, to), path: [from, to] });
      pushEdge(graph, toNodeId, { to: fromNodeId, cost: distance(from, to), path: [to, from] });
    }
  }

  const startProjection = nearestProjection(usableSegments, start);
  const goalProjection = nearestProjection(usableSegments, goal);
  if (!startProjection || !goalProjection) {
    return null;
  }

  const virtualStart = "__route_start";
  const virtualGoal = "__route_goal";
  nodeCoords.set(virtualStart, startProjection.point);
  nodeCoords.set(virtualGoal, goalProjection.point);

  for (const projection of [startProjection, goalProjection]) {
    const virtualId = projection === startProjection ? virtualStart : virtualGoal;
    for (const nodeId of [projection.fromNodeId, projection.toNodeId]) {
      const nodeCoord = nodeCoords.get(nodeId);
      if (!nodeCoord) {
        continue;
      }

      pushEdge(graph, virtualId, {
        to: nodeId,
        cost: distance(projection.point, nodeCoord),
        path: [projection.point, nodeCoord],
      });
      pushEdge(graph, nodeId, {
        to: virtualId,
        cost: distance(nodeCoord, projection.point),
        path: [nodeCoord, projection.point],
      });
    }
  }

  if (
    startProjection.segmentId === goalProjection.segmentId &&
    startProjection.segmentIndex === goalProjection.segmentIndex
  ) {
    const directCost = distance(startProjection.point, goalProjection.point);
    pushEdge(graph, virtualStart, { to: virtualGoal, cost: directCost, path: [startProjection.point, goalProjection.point] });
    pushEdge(graph, virtualGoal, { to: virtualStart, cost: directCost, path: [goalProjection.point, startProjection.point] });
  }

  const open = new Set<string>([virtualStart]);
  const cameFrom = new Map<string, { previous: string; path: Coord[] }>();
  const gScore = new Map<string, number>([[virtualStart, 0]]);
  const fScore = new Map<string, number>([[virtualStart, distance(startProjection.point, goalProjection.point)]]);

  while (open.size > 0) {
    let current = "";
    let bestScore = Number.POSITIVE_INFINITY;

    for (const candidate of open) {
      const score = fScore.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (score < bestScore) {
        current = candidate;
        bestScore = score;
      }
    }

    if (current === virtualGoal) {
      return reconstruct(cameFrom, current);
    }

    open.delete(current);

    for (const edge of graph.get(current) ?? []) {
      const nextScore = (gScore.get(current) ?? Number.POSITIVE_INFINITY) + edge.cost;
      if (nextScore >= (gScore.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        continue;
      }

      const currentCoord = nodeCoords.get(edge.to);
      const goalCoord = nodeCoords.get(virtualGoal);
      cameFrom.set(edge.to, { previous: current, path: edge.path });
      gScore.set(edge.to, nextScore);
      fScore.set(edge.to, nextScore + (currentCoord && goalCoord ? distance(currentCoord, goalCoord) : 0));
      open.add(edge.to);
    }
  }

  return null;
}

export function transportCoordKey(coord: Coord) {
  return key(coord);
}
