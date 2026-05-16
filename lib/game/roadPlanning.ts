import {
  MAX_TERRAIN_HEIGHT,
  MIN_TERRAIN_HEIGHT,
  ROAD_EARTHWORK_LIMIT,
  WATER_LEVEL,
} from "@/lib/game/constants";
import { tileTypeFromHeight } from "@/lib/game/terrain";
import type { Coord, Tile } from "@/lib/game/types";

function sameCoord(a: Coord, b: Coord) {
  return a.x === b.x && a.y === b.y;
}

function dedupePath(path: Coord[]) {
  return path.filter((coord, index) => index === 0 || !sameCoord(coord, path[index - 1]));
}

function clampTile(tiles: Tile[][], coord: Coord) {
  return {
    x: Math.max(0, Math.min((tiles[0]?.length ?? 1) - 1, coord.x)),
    y: Math.max(0, Math.min(tiles.length - 1, coord.y)),
  };
}

function tileCanCarryRoad(tile: Tile | undefined) {
  return Boolean(tile && (tile.road || (tile.type === "grass" && !tile.stopId && !tile.depotId)));
}

export function canUseRoadPlanPoint(tiles: Tile[][], coord: Coord) {
  return tileCanCarryRoad(tiles[coord.y]?.[coord.x]);
}

function axisPath(from: Coord, to: Coord, horizontalFirst: boolean) {
  const path: Coord[] = [];
  const mid = horizontalFirst ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
  const legs = [
    [from, mid],
    [mid, to],
  ];

  for (const [start, end] of legs) {
    const dx = Math.sign(end.x - start.x);
    const dy = Math.sign(end.y - start.y);
    const steps = Math.abs(end.x - start.x) + Math.abs(end.y - start.y);

    for (let step = 0; step <= steps; step += 1) {
      path.push({
        x: start.x + dx * step,
        y: start.y + dy * step,
      });
    }
  }

  return dedupePath(path);
}

function lineFootprintPath(tiles: Tile[][], from: Coord, to: Coord) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
  const path: Coord[] = [];

  for (let step = 0; step <= steps; step += 1) {
    path.push(
      clampTile(tiles, {
        x: Math.round(from.x + (dx * step) / steps),
        y: Math.round(from.y + (dy * step) / steps),
      }),
    );
  }

  return dedupePath(path);
}

function scorePath(tiles: Tile[][], path: Coord[]) {
  const blocked = path.some((coord) => !tileCanCarryRoad(tiles[coord.y]?.[coord.x]));
  if (blocked) {
    return Number.POSITIVE_INFINITY;
  }

  return path.reduce((score, coord) => score + (tiles[coord.y]?.[coord.x]?.road ? 0 : 1), 0);
}

function planSegment(tiles: Tile[][], from: Coord, to: Coord) {
  const candidates = [
    lineFootprintPath(tiles, from, to),
    axisPath(from, to, true),
    axisPath(from, to, false),
  ]
    .map((path, index) => ({
      path,
      index,
      score: scorePath(tiles, path),
    }))
    .filter((candidate) => Number.isFinite(candidate.score))
    .sort((a, b) => a.score - b.score || a.index - b.index);

  if (candidates.length === 0) {
    return null;
  }

  return candidates[0].path;
}

export function buildRoadPlan(tiles: Tile[][], points: Coord[]) {
  if (points.length < 2) {
    return null;
  }

  const path: Coord[] = [];

  for (let index = 1; index < points.length; index += 1) {
    const segment = planSegment(tiles, points[index - 1], points[index]);
    if (!segment) {
      return null;
    }

    path.push(...(path.length > 0 ? segment.slice(1) : segment));
  }

  const uniqueNewRoads = new Map<string, Coord>();
  for (const coord of path) {
    if (!tiles[coord.y]?.[coord.x]?.road) {
      uniqueNewRoads.set(`${coord.x},${coord.y}`, coord);
    }
  }

  return {
    path,
    newRoads: [...uniqueNewRoads.values()],
  };
}

export interface RoadEarthworkChange extends Coord {
  height: number;
}

export interface RoadEarthworkPlan {
  valid: boolean;
  maxDelta: number;
  changes: RoadEarthworkChange[];
}

interface CorridorChange extends RoadEarthworkChange {
  distance: number;
}

interface RoadGradeSample extends Coord {
  height: number;
}

const ROAD_CORRIDOR_RADIUS = 2.35;
const ROAD_SURFACE_RADIUS = 0.52;
const ROAD_MAX_GRADE_STEP = 2.25;
const ROAD_GRADE_SMOOTHING = 0.22;

function coordKey(coord: Coord) {
  return `${coord.x},${coord.y}`;
}

function roundHalf(value: number) {
  return Math.round(value * 2) / 2;
}

function tileHeight(tiles: Tile[][], coord: Coord) {
  const x = Math.max(0, Math.min((tiles[0]?.length ?? 1) - 1, Math.round(coord.x)));
  const y = Math.max(0, Math.min(tiles.length - 1, Math.round(coord.y)));
  return tiles[y]?.[x]?.height ?? WATER_LEVEL + 1;
}

function smoothedTileHeight(tiles: Tile[][], coord: Coord) {
  const centerX = Math.max(0, Math.min((tiles[0]?.length ?? 1) - 1, Math.round(coord.x)));
  const centerY = Math.max(0, Math.min(tiles.length - 1, Math.round(coord.y)));
  let total = 0;
  let weightTotal = 0;

  for (let y = centerY - 1; y <= centerY + 1; y += 1) {
    for (let x = centerX - 1; x <= centerX + 1; x += 1) {
      const tile = tiles[y]?.[x];
      if (!tile) {
        continue;
      }

      const weight = x === centerX && y === centerY ? 3 : 1;
      total += tile.height * weight;
      weightTotal += weight;
    }
  }

  return weightTotal > 0 ? total / weightTotal : tileHeight(tiles, coord);
}

function coordDistance(a: Coord, b: Coord) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function normalizeCoordVector(vector: Coord) {
  const length = Math.hypot(vector.x, vector.y);
  return length > 0 ? { x: vector.x / length, y: vector.y / length } : { x: 0, y: 0 };
}

function addUniqueCoord(points: Coord[], point: Coord) {
  const last = points.at(-1);
  if (!last || coordDistance(last, point) > 0.01) {
    points.push(point);
  }
}

function clampHeight(height: number) {
  return Math.max(MIN_TERRAIN_HEIGHT, Math.min(MAX_TERRAIN_HEIGHT, roundHalf(height)));
}

function canShapeRoadShoulder(tile: Tile | undefined, roadKeys: Set<string>, key: string) {
  return Boolean(tile && !roadKeys.has(key) && tile.type !== "water" && !tile.stopId && !tile.depotId);
}

function smoothstep(value: number) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

function shoulderTargetHeight(tile: Tile, roadHeight: number, distance: number) {
  const blend = smoothstep((distance - ROAD_SURFACE_RADIUS) / (ROAD_CORRIDOR_RADIUS - ROAD_SURFACE_RADIUS));
  return clampHeight(roadHeight * (1 - blend) + tile.height * blend);
}

function setCorridorChange(changesByKey: Map<string, CorridorChange>, key: string, change: CorridorChange) {
  const existing = changesByKey.get(key);
  if (!existing || change.distance < existing.distance) {
    changesByKey.set(key, change);
  }
}

function appendCurveCorner(path: Coord[], previous: Coord, current: Coord, next: Coord) {
  const incomingLength = coordDistance(previous, current);
  const outgoingLength = coordDistance(current, next);

  if (incomingLength < 0.01 || outgoingLength < 0.01) {
    addUniqueCoord(path, current);
    return;
  }

  const incoming = normalizeCoordVector({ x: current.x - previous.x, y: current.y - previous.y });
  const outgoing = normalizeCoordVector({ x: next.x - current.x, y: next.y - current.y });
  const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;

  if (dot > 0.985) {
    addUniqueCoord(path, current);
    return;
  }

  const radius = Math.min(0.78, incomingLength * 0.62, outgoingLength * 0.62);
  const before = {
    x: current.x - incoming.x * radius,
    y: current.y - incoming.y * radius,
  };
  const after = {
    x: current.x + outgoing.x * radius,
    y: current.y + outgoing.y * radius,
  };

  addUniqueCoord(path, before);
  for (let step = 1; step <= 12; step += 1) {
    const t = step / 12;
    const inverse = 1 - t;
    addUniqueCoord(path, {
      x: inverse * inverse * before.x + 2 * inverse * t * current.x + t * t * after.x,
      y: inverse * inverse * before.y + 2 * inverse * t * current.y + t * t * after.y,
    });
  }
}

function createSafeBezierPath(points: Coord[]) {
  if (points.length <= 2) {
    return points;
  }

  const isClosed = coordDistance(points[0], points[points.length - 1]) < 0.01;
  if (isClosed && points.length > 3) {
    const controls = points.slice(0, -1);
    const path: Coord[] = [];

    controls.forEach((current, index) => {
      appendCurveCorner(path, controls[(index - 1 + controls.length) % controls.length], current, controls[(index + 1) % controls.length]);
    });

    if (path.length > 0) {
      addUniqueCoord(path, path[0]);
    }

    return path;
  }

  const path: Coord[] = [points[0]];
  for (let index = 1; index < points.length - 1; index += 1) {
    appendCurveCorner(path, points[index - 1], points[index], points[index + 1]);
  }
  addUniqueCoord(path, points[points.length - 1]);
  return path;
}

function subdivideRoadCoords(points: Coord[], maxStep = 0.25) {
  if (points.length < 2) {
    return points;
  }

  const projected: Coord[] = [];
  addUniqueCoord(projected, points[0]);

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const distance = coordDistance(previous, current);
    const steps = Math.max(1, Math.ceil(distance / maxStep));

    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      addUniqueCoord(projected, {
        x: previous.x + (current.x - previous.x) * t,
        y: previous.y + (current.y - previous.y) * t,
      });
    }
  }

  return projected;
}

function closestPathIndex(path: Coord[], point: Coord, startAt: number) {
  let bestIndex = startAt;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = startAt; index < path.length; index += 1) {
    const candidate = path[index];
    const distance = Math.abs(candidate.x - point.x) + Math.abs(candidate.y - point.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }

    if (distance === 0) {
      break;
    }
  }

  return bestIndex;
}

function roadAnchorIndexes(path: Coord[], controls: Coord[]) {
  if (path.length === 0) {
    return [];
  }

  if (controls.length < 2) {
    return [0, path.length - 1];
  }

  const indexes: number[] = [];
  let startAt = 0;

  for (const control of controls) {
    const index = closestPathIndex(path, control, startAt);
    indexes.push(index);
    startAt = index;
  }

  indexes[0] = 0;
  indexes[indexes.length - 1] = path.length - 1;
  return [...new Set(indexes)].sort((a, b) => a - b);
}

function terrainFollowingGrade(tiles: Tile[][], path: Coord[]) {
  if (path.length === 0) {
    return [];
  }

  const raw = path.map((coord) => Math.max(WATER_LEVEL + 0.5, smoothedTileHeight(tiles, coord)));
  let grade = [...raw];

  for (let pass = 0; pass < 2; pass += 1) {
    grade = grade.map((height, index) => {
      if (index === 0 || index === grade.length - 1) {
        return raw[index];
      }

      const neighborAverage = (grade[index - 1] + grade[index + 1]) / 2;
      return raw[index] * (1 - ROAD_GRADE_SMOOTHING) + neighborAverage * ROAD_GRADE_SMOOTHING;
    });
  }

  for (let index = 1; index < grade.length; index += 1) {
    const previous = grade[index - 1];
    grade[index] = Math.max(previous - ROAD_MAX_GRADE_STEP, Math.min(previous + ROAD_MAX_GRADE_STEP, grade[index]));
  }

  for (let index = grade.length - 2; index >= 0; index -= 1) {
    const next = grade[index + 1];
    grade[index] = Math.max(next - ROAD_MAX_GRADE_STEP, Math.min(next + ROAD_MAX_GRADE_STEP, grade[index]));
  }

  return grade.map(clampHeight);
}

function plannedRoadHeights(tiles: Tile[][], path: Coord[]) {
  const grade = terrainFollowingGrade(tiles, path);
  const heights = new Map<string, number>();

  path.forEach((coord, index) => {
    const height = grade[index];
    if (height !== undefined) {
      heights.set(coordKey(coord), height);
    }
  });

  return heights;
}

function plannedRoadGradeSamples(tiles: Tile[][], controls: Coord[]) {
  const visualPath = subdivideRoadCoords(createSafeBezierPath(controls));
  const grade = terrainFollowingGrade(tiles, visualPath);

  return visualPath
    .map((coord, index) => ({ ...coord, height: grade[index] }))
    .filter((sample): sample is RoadGradeSample => sample.height !== undefined);
}

export function createRoadEarthworkPlan(tiles: Tile[][], path: Coord[], controls: Coord[] = path): RoadEarthworkPlan {
  const roadKeys = new Set(path.map(coordKey));
  const roadHeights = plannedRoadHeights(tiles, path);
  const roadGradeSamples = plannedRoadGradeSamples(tiles, controls);
  const changesByKey = new Map<string, CorridorChange>();
  let maxDelta = 0;

  for (const point of path) {
    const tile = tiles[point.y]?.[point.x];
    const targetHeight = roadHeights.get(coordKey(point));
    if (!tile || targetHeight === undefined) {
      continue;
    }

    const delta = Math.abs(tile.height - targetHeight);
    maxDelta = Math.max(maxDelta, delta);
    changesByKey.set(coordKey(point), { x: point.x, y: point.y, height: targetHeight, distance: 0 });
  }

  for (const sample of roadGradeSamples) {
    const minY = Math.floor(sample.y - ROAD_CORRIDOR_RADIUS);
    const maxY = Math.ceil(sample.y + ROAD_CORRIDOR_RADIUS);
    const minX = Math.floor(sample.x - ROAD_CORRIDOR_RADIUS);
    const maxX = Math.ceil(sample.x + ROAD_CORRIDOR_RADIUS);

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const shoulder = { x, y };
        const key = coordKey(shoulder);
        const tile = tiles[y]?.[x];
        if (!canShapeRoadShoulder(tile, roadKeys, key)) {
          continue;
        }

        const distance = Math.hypot(sample.x - x, sample.y - y);
        if (distance > ROAD_CORRIDOR_RADIUS) {
          continue;
        }

        const height = shoulderTargetHeight(tile as Tile, sample.height, distance);
        if (Math.abs((tile as Tile).height - height) < 0.25) {
          continue;
        }

        setCorridorChange(changesByKey, key, { x, y, height, distance });
      }
    }
  }

  return {
    valid: maxDelta <= ROAD_EARTHWORK_LIMIT,
    maxDelta,
    changes: [...changesByKey.values()].map(({ x, y, height }) => ({ x, y, height })),
  };
}

export function applyRoadEarthwork(tiles: Tile[][], earthwork: RoadEarthworkPlan) {
  const changes = new Map(earthwork.changes.map((change) => [coordKey(change), change]));
  return tiles.map((row) =>
    row.map((tile) => {
      const change = changes.get(coordKey(tile));
      if (!change) {
        return tile;
      }

      return {
        ...tile,
        height: change.height,
        type: tileTypeFromHeight(change.height),
      };
    }),
  );
}
