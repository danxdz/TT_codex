import { create } from "zustand";
import { persist, type PersistStorage } from "zustand/middleware";
import {
  BUS_CAPACITY,
  BUS_SPEED_TILES_PER_SECOND,
  COSTS,
  DELIVERY_REWARD,
  DEFAULT_WORLD_SEED,
  MAX_TERRAIN_HEIGHT,
  MIN_TERRAIN_HEIGHT,
  PASSENGER_SPAWN_SECONDS,
  PASSENGERS_PER_SPAWN,
  ROAD_EARTHWORK_LIMIT,
  STARTING_MONEY,
  TERRAFORM_STEP,
  WATER_LEVEL,
  WORLD_SIZE_PRESETS,
} from "@/lib/game/constants";
import { findRoadPath } from "@/lib/game/pathfinding";
import { applyRoadEarthwork, buildRoadPlan, canUseRoadPlanPoint, createRoadEarthworkPlan } from "@/lib/game/roadPlanning";
import { createInitialTiles, tileTypeFromHeight } from "@/lib/game/terrain";
import { findTransportPath } from "@/lib/game/transportNetwork";
import type {
  Bus,
  BusDepot,
  BusStop,
  City,
  Coord,
  DebugEvent,
  GameLog,
  Industry,
  RoadAlignment,
  Route,
  GameState,
  ScreenRect,
  Tile,
  Tool,
  WorldBounds,
  WorldSize,
} from "@/lib/game/types";

interface GameActions {
  setTool: (tool: Tool) => void;
  setHoveredTile: (coord: Coord | null) => void;
  selectTile: (coord: Coord | null) => void;
  selectRoute: (routeId: string | null) => void;
  selectBus: (busId: string | null) => void;
  closeBusPanel: (busId: string) => void;
  setShowGrid: (showGrid: boolean) => void;
  setShowShadows: (showShadows: boolean) => void;
  setBusCameraFollow: (busId: string | null) => void;
  locateBus: (busId: string) => void;
  setBusCameraViewport: (viewport: GameState["busCameraViewport"]) => void;
  setBusCameraViewportForBus: (busId: string, viewport: ScreenRect | null) => void;
  clearDebugEvents: () => void;
  addDebugEvent: (tag: DebugEvent["tag"], message: string, data?: Record<string, unknown>) => void;
  handleTileClick: (coord: Coord) => void;
  handleTileDoubleClick: (coord: Coord) => void;
  handleRoadClick: (alignmentId: string, coord: Coord) => void;
  handleRoadDoubleClick: (alignmentId: string, coord: Coord) => void;
  moveRoadControlPoint: (alignmentId: string, controlIndex: number, coord: Coord) => void;
  moveRoadNode: (nodeId: string, coord: Coord) => void;
  setRoadCurveRadius: (alignmentId: string, controlIndex: number, radius: number) => void;
  commitRoadDraft: (coord?: Coord) => void;
  undoRoadDraftPoint: () => void;
  cancelRoadDraft: () => void;
  buildRoad: (coord: Coord) => void;
  removeRoad: (coord: Coord) => void;
  removeStop: (stopId: string) => void;
  removeDepot: (depotId: string) => void;
  removeBus: (busId: string) => void;
  setStopFarePercent: (stopId: string, farePercent: number) => void;
  setStopAppeal: (stopId: string, appeal: number) => void;
  flipStopSide: (stopId: string) => void;
  buildBusStop: (coord: Coord) => void;
  buildBusDepot: (coord: Coord) => void;
  selectStopForRoute: (stopId: string) => void;
  removeRoute: (routeId: string) => void;
  appendStopToRoute: (routeId: string, stopId: string) => void;
  removeRouteWaypoint: (routeId: string, index: number) => void;
  moveRouteWaypoint: (routeId: string, index: number, direction: -1 | 1) => void;
  assignBusRoute: (busId: string, routeId: string | null) => void;
  startBusService: (busId: string) => void;
  toggleBusPaused: (busId: string) => void;
  sendBusToDepot: (busId: string) => void;
  refuelBus: (busId: string) => void;
  startRouteBuses: (routeId: string) => void;
  sendRouteBusesToDepot: (routeId: string) => void;
  setTerraformBrushSize: (size: number) => void;
  setTerraformIntensity: (intensity: number) => void;
  applyTerrainTool: () => void;
  cancelTerrainTool: () => void;
  undoTerrainTool: () => void;
  nudgeTerrain: (coord: Coord, direction: 1 | -1) => void;
  terraformTile: (coord: Coord, delta: number) => void;
  flattenTerrain: (coord: Coord) => void;
  regenerateWorld: (seed: string, worldSize?: WorldSize) => void;
  buyBus: () => void;
  tick: (deltaSeconds: number) => void;
}

type GameStore = GameState & GameActions;
type PersistedGameState = Pick<
  GameState,
  | "money"
  | "tiles"
  | "selectedTool"
  | "hoveredTile"
  | "selectedTile"
  | "selectedRoadAlignmentId"
  | "selectedRouteId"
  | "selectedBusId"
  | "openBusPanelIds"
  | "showGrid"
  | "showShadows"
  | "busCameraFollowId"
  | "busLocateRequest"
  | "busCameraViewport"
  | "busCameraViewports"
  | "terraformBrushSize"
  | "terraformIntensity"
  | "roadDraftPoints"
  | "transportNodes"
  | "roadAlignments"
  | "routeDraftStopIds"
  | "stops"
  | "depots"
  | "cities"
  | "industries"
  | "routes"
  | "buses"
  | "logs"
  | "debugEvents"
	  | "worldSeed"
	  | "worldSize"
	  | "worldBounds"
	  | "passengerSpawnTimer"
  | "nextLogId"
  | "nextDebugEventId"
>;
const BUS_DWELL_BASE_SECONDS = 0.45;
const BUS_DWELL_SECONDS_PER_PASSENGER = 0.16;
const BUS_MIN_FOLLOW_DISTANCE_TILES = 0.44;
const BUS_MIN_COLLISION_DISTANCE_TILES = 0.26;
const BUS_CONFLICT_APPROACH_PROGRESS = 0.9;
const BUS_CONFLICT_EXIT_PROGRESS = 0.74;
const BUS_AUTO_REFUEL_THRESHOLD = 0.15;
const BUS_AUTO_REFUEL_RESUME_THRESHOLD = 0.95;
const BUS_ACCELERATION_TILES_PER_SECOND_SQUARED = 0.95;
const BUS_BRAKE_TILES_PER_SECOND_SQUARED = 3.2;
const BUS_CURVE_LOOKAHEAD_PROGRESS = 0.55;
const BUS_TURNAROUND_SECONDS = 2.2;
const STOP_WAIT_HISTORY_LIMIT = 36;
const DEFAULT_STOP_FARE_PERCENT = 100;
const DEFAULT_STOP_APPEAL = 100;
const MIN_STOP_FARE_PERCENT = 60;
const MAX_STOP_FARE_PERCENT = 160;
const MIN_STOP_APPEAL = 50;
const MAX_STOP_APPEAL = 150;
const PASSENGER_BASE_TRIP_TILES = 12;
const PASSENGER_BASE_TRIP_SECONDS = 18;
const PASSENGER_MIN_TRIP_MULTIPLIER = 0.65;
const PASSENGER_MAX_TRIP_MULTIPLIER = 3.5;
const DEBUG_EVENT_LIMIT = 120;
export const SAVE_STORAGE_KEY = "transport-tycoon-save-v1";
const SAVE_WRITE_DELAY_MS = 900;

let pendingSaveName: string | null = null;
let pendingSaveValue: { state: PersistedGameState; version?: number } | null = null;
let pendingSaveTimer: number | null = null;
let saveFlushListenerInstalled = false;

function writePendingSave() {
  if (!pendingSaveName || !pendingSaveValue || typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(pendingSaveName, JSON.stringify(pendingSaveValue));
  } catch (error) {
    console.warn("Could not save transport world.", error);
  }
}

function flushPendingSave() {
  if (pendingSaveTimer) {
    window.clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  writePendingSave();
}

function createDebouncedPersistStorage(): PersistStorage<PersistedGameState> {
  return {
    getItem: (name) => {
      if (typeof window === "undefined") {
        return null;
      }

      const raw = window.localStorage.getItem(name);
      if (!raw) {
        return null;
      }

      try {
        return JSON.parse(raw) as { state: PersistedGameState; version?: number };
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (typeof window === "undefined") {
        return;
      }

      pendingSaveName = name;
      pendingSaveValue = value;
      if (pendingSaveTimer) {
        window.clearTimeout(pendingSaveTimer);
      }
      pendingSaveTimer = window.setTimeout(() => {
        pendingSaveTimer = null;
        writePendingSave();
      }, SAVE_WRITE_DELAY_MS);

      if (!saveFlushListenerInstalled) {
        saveFlushListenerInstalled = true;
        window.addEventListener("beforeunload", flushPendingSave);
        window.addEventListener("pagehide", flushPendingSave);
      }
    },
    removeItem: (name) => {
      if (typeof window === "undefined") {
        return;
      }

      if (pendingSaveName === name) {
        pendingSaveName = null;
        pendingSaveValue = null;
      }
      if (pendingSaveTimer) {
        window.clearTimeout(pendingSaveTimer);
        pendingSaveTimer = null;
      }
      window.localStorage.removeItem(name);
    },
  };
}

function worldBoundsForSize(worldSize: WorldSize): WorldBounds {
  const preset = WORLD_SIZE_PRESETS[worldSize] ?? WORLD_SIZE_PRESETS.small;
  return { width: preset.width, height: preset.height };
}

function worldBoundsFromTiles(tiles: Tile[][]): WorldBounds {
  return {
    width: tiles[0]?.length ?? WORLD_SIZE_PRESETS.small.width,
    height: tiles.length || WORLD_SIZE_PRESETS.small.height,
  };
}

function persistedGameState(state: GameStore): PersistedGameState {
  return {
    money: state.money,
    tiles: state.tiles,
    selectedTool: state.selectedTool,
    hoveredTile: state.hoveredTile,
    selectedTile: state.selectedTile,
    selectedRoadAlignmentId: state.selectedRoadAlignmentId,
    selectedRouteId: state.selectedRouteId,
    selectedBusId: state.selectedBusId,
    openBusPanelIds: state.openBusPanelIds,
    showGrid: state.showGrid,
    showShadows: state.showShadows,
    busCameraFollowId: state.busCameraFollowId,
    busLocateRequest: state.busLocateRequest,
    busCameraViewport: state.busCameraViewport,
    busCameraViewports: state.busCameraViewports,
    terraformBrushSize: state.terraformBrushSize,
    terraformIntensity: state.terraformIntensity,
    roadDraftPoints: state.roadDraftPoints,
    transportNodes: state.transportNodes,
    roadAlignments: state.roadAlignments,
    routeDraftStopIds: state.routeDraftStopIds,
    stops: state.stops,
    depots: state.depots,
    cities: state.cities,
    industries: state.industries,
    routes: state.routes,
    buses: state.buses,
    logs: state.logs,
    debugEvents: state.debugEvents,
	    worldSeed: state.worldSeed,
	    worldSize: state.worldSize,
	    worldBounds: state.worldBounds,
	    passengerSpawnTimer: state.passengerSpawnTimer,
    nextLogId: state.nextLogId,
    nextDebugEventId: state.nextDebugEventId,
  };
}

function cloneTilesWithChange(tiles: Tile[][], coord: Coord, change: Partial<Tile>) {
  return tiles.map((row, y) =>
    y === coord.y ? row.map((tile, x) => (x === coord.x ? { ...tile, ...change } : tile)) : row,
  );
}

function cloneTilesWithRoads(tiles: Tile[][], roads: Coord[]) {
  const roadKeys = new Set(roads.map((coord) => `${coord.x},${coord.y}`));
  return tiles.map((row) => row.map((tile) => (roadKeys.has(`${tile.x},${tile.y}`) ? { ...tile, road: true } : tile)));
}

function cloneTilesForRoadAlignments(tiles: Tile[][], alignments: RoadAlignment[]) {
  const roadKeys = new Set(alignments.flatMap((alignment) => alignment.path.map(coordKey)));
  return tiles.map((row) =>
    row.map((tile) => ({
      ...tile,
      road: roadKeys.has(coordKey(tile)),
    })),
  );
}

function cloneTilesWithDepot(tiles: Tile[][], depot: BusDepot) {
  const footprint = depotFootprint(depot);
  const footprintKeys = new Set(footprint.map(coordKey));
  return tiles.map((row) =>
    row.map((tile) => (footprintKeys.has(coordKey(tile)) ? { ...tile, depotId: depot.id } : tile)),
  );
}

function cloneTilesWithoutDepot(tiles: Tile[][], depot: BusDepot) {
  const footprint = depotFootprint(depot);
  const footprintKeys = new Set(footprint.map(coordKey));
  return tiles.map((row) =>
    row.map((tile) => (footprintKeys.has(coordKey(tile)) ? { ...tile, depotId: undefined } : tile)),
  );
}

function replaceAlignmentRoadFootprint(
  tiles: Tile[][],
  alignments: RoadAlignment[],
  alignmentId: string,
  nextPath: Coord[],
) {
  const nextKeys = new Set(nextPath.map(coordKey));
  const protectedRoadKeys = new Set(
    alignments
      .filter((alignment) => alignment.id !== alignmentId)
      .flatMap((alignment) => alignment.path.map(coordKey)),
  );

  return tiles.map((row) =>
    row.map((tile) => {
      const key = coordKey(tile);
      if (nextKeys.has(key)) {
        return { ...tile, road: true };
      }

      if (!protectedRoadKeys.has(key) && alignments.some((alignment) => alignment.id === alignmentId && alignment.path.some((point) => coordKey(point) === key))) {
        return { ...tile, road: false };
      }

      return tile;
    }),
  );
}

function replaceAlignmentRoadFootprintWithEarthwork(
  tiles: Tile[][],
  alignments: RoadAlignment[],
  alignmentId: string,
  nextPath: Coord[],
  controls: Coord[] = nextPath,
) {
  const roadTiles = replaceAlignmentRoadFootprint(tiles, alignments, alignmentId, nextPath);
  return applyRoadEarthwork(roadTiles, createRoadEarthworkPlan(roadTiles, nextPath, controls));
}

function nearestPathIndex(path: Coord[], coord: Coord) {
  return path.reduce(
    (best, point, index) => {
      const distance = coordDistance(point, coord);
      return distance < best.distance ? { index, distance } : best;
    },
    { index: 0, distance: Number.POSITIVE_INFINITY },
  ).index;
}

function roadPathFraction(path: Coord[], coord: Coord) {
  if (path.length <= 1) {
    return 0;
  }

  return nearestPathIndex(path, coord) / (path.length - 1);
}

function roadAlignmentForCoord(alignments: RoadAlignment[], coord: Coord, preferredAlignmentId?: string | null) {
  const candidates = alignments.filter((alignment) => alignment.path.some((point) => coordKey(point) === coordKey(coord)));
  return candidates.find((alignment) => alignment.id === preferredAlignmentId) ?? candidates[0] ?? null;
}

function attachStopToRoad(stop: BusStop, alignments: RoadAlignment[], preferredAlignmentId?: string | null): BusStop {
  const alignment = roadAlignmentForCoord(alignments, stop, preferredAlignmentId ?? stop.roadAlignmentId);
  if (!alignment) {
    return stop;
  }

  return {
    ...stop,
    roadAlignmentId: alignment.id,
    roadPathFraction: roadPathFraction(alignment.path, stop),
  };
}

function reconcileStopRoadAttachments(stops: BusStop[], alignments: RoadAlignment[]) {
  return stops.map((stop) => attachStopToRoad(stop, alignments));
}

function nearestAvailableStopCoord(tiles: Tile[][], path: Coord[], desiredIndex: number, occupiedKeys: Set<string>) {
  for (let offset = 0; offset < path.length; offset += 1) {
    const indexes = offset === 0 ? [desiredIndex] : [desiredIndex - offset, desiredIndex + offset];
    for (const index of indexes) {
      const coord = path[index];
      const key = coord ? coordKey(coord) : null;
      const tile = coord ? tiles[coord.y]?.[coord.x] : null;
      if (coord && key && tile?.road && !tile.depotId && !occupiedKeys.has(key)) {
        return coord;
      }
    }
  }

  return null;
}

function moveStopsWithRoadPath(
  tiles: Tile[][],
  stops: BusStop[],
  alignmentId: string,
  oldPath: Coord[],
  nextPath: Coord[],
) {
  if (oldPath.length === 0 || nextPath.length === 0) {
    return { tiles, stops, movedCount: 0 };
  }

  const oldPathKeys = new Set(oldPath.map(coordKey));
  const movingStops = stops.filter((stop) => stop.roadAlignmentId === alignmentId || oldPathKeys.has(coordKey(stop)));
  if (movingStops.length === 0) {
    return { tiles, stops, movedCount: 0 };
  }

  const movingStopIds = new Set(movingStops.map((stop) => stop.id));
  let nextTiles = tiles.map((row) =>
    row.map((tile) => (tile.stopId && movingStopIds.has(tile.stopId) ? { ...tile, stopId: undefined } : tile)),
  );
  const occupiedKeys = new Set(stops.filter((stop) => !movingStopIds.has(stop.id)).map(coordKey));
  const movedById = new Map<string, Coord>();

  for (const stop of movingStops) {
    const oldIndex = nearestPathIndex(oldPath, stop);
    const fraction =
      stop.roadAlignmentId === alignmentId && Number.isFinite(stop.roadPathFraction)
        ? Math.max(0, Math.min(1, stop.roadPathFraction ?? 0))
        : oldPath.length > 1
          ? oldIndex / (oldPath.length - 1)
          : 0;
    const desiredIndex = Math.max(0, Math.min(nextPath.length - 1, Math.round(fraction * (nextPath.length - 1))));
    const nextCoord = nearestAvailableStopCoord(nextTiles, nextPath, desiredIndex, occupiedKeys);
    if (!nextCoord) {
      occupiedKeys.add(coordKey(stop));
      movedById.set(stop.id, stop);
      continue;
    }

    occupiedKeys.add(coordKey(nextCoord));
    movedById.set(stop.id, nextCoord);
    nextTiles = cloneTilesWithChange(nextTiles, nextCoord, { stopId: stop.id });
  }

  let movedCount = 0;
  const nextStops = stops.map((stop) => {
    const coord = movedById.get(stop.id);
    if (!coord) {
      return stop;
    }

    if (coord.x !== stop.x || coord.y !== stop.y) {
      movedCount += 1;
    }

    return { ...stop, x: coord.x, y: coord.y, roadAlignmentId: alignmentId, roadPathFraction: roadPathFraction(nextPath, coord) };
  });

  return { tiles: nextTiles, stops: nextStops, movedCount };
}

function followMovedSelectedStop(selectedTile: Coord | null, oldStops: BusStop[], nextStops: BusStop[]) {
  if (!selectedTile) {
    return selectedTile;
  }

  const selectedStop = oldStops.find((stop) => stop.x === selectedTile.x && stop.y === selectedTile.y);
  const movedStop = selectedStop ? nextStops.find((stop) => stop.id === selectedStop.id) : null;
  return movedStop ? { x: movedStop.x, y: movedStop.y } : selectedTile;
}

function findAdjacentRoad(tiles: Tile[][], coord: Coord): Coord | null {
  const candidates = [
    { x: coord.x + 1, y: coord.y },
    { x: coord.x - 1, y: coord.y },
    { x: coord.x, y: coord.y + 1 },
    { x: coord.x, y: coord.y - 1 },
  ];

  return candidates.find((candidate) => tiles[candidate.y]?.[candidate.x]?.road) ?? null;
}

function getStopAccessRoad(tiles: Tile[][], stop: BusStop) {
  return tiles[stop.y]?.[stop.x]?.road ? { x: stop.x, y: stop.y } : findAdjacentRoad(tiles, stop);
}

function getDepotAccessPose(tiles: Tile[][], depot: BusDepot) {
  for (const point of depotFootprint(depot)) {
    const road = findAdjacentRoad(tiles, point);
    if (road) {
      const away = {
        x: Math.sign(point.x - road.x),
        y: Math.sign(point.y - road.y),
      };
      return { road, bay: point, away };
    }
  }

  return null;
}

function getDepotAccessRoad(tiles: Tile[][], depot: BusDepot) {
  return getDepotAccessPose(tiles, depot)?.road ?? null;
}

function getDepotParkingCoord(tiles: Tile[][], depot: BusDepot, slot = 0): Coord {
  const pose = getDepotAccessPose(tiles, depot);
  if (!pose) {
    return { x: depot.x + 0.5, y: depot.y + 0.7 };
  }

  const lateral = { x: -pose.away.y, y: pose.away.x };
  const slotOffset = slot % 2 === 0 ? -0.18 : 0.18;
  return {
    x: pose.bay.x + pose.away.x * 0.42 + lateral.x * slotOffset,
    y: pose.bay.y + pose.away.y * 0.42 + lateral.y * slotOffset,
  };
}

function extendPathToDepotParking(path: Coord[], tiles: Tile[][], depot: BusDepot, slot = 0) {
  const parking = getDepotParkingCoord(tiles, depot, slot);
  const accessRoad = getDepotAccessRoad(tiles, depot);
  const extended = [...path];

  if (accessRoad && (extended.length === 0 || coordDistance(extended[extended.length - 1], accessRoad) > 0.01)) {
    extended.push(accessRoad);
  }

  extended.push(parking);
  return extended;
}

function createDepotExitPath(tiles: Tile[][], alignments: RoadAlignment[], depot: BusDepot, routeStart: Coord) {
  const accessRoad = getDepotAccessRoad(tiles, depot);
  if (!accessRoad) {
    return null;
  }

  const parking = getDepotParkingCoord(tiles, depot);
  const roadPath = findTransportPath(alignments, accessRoad, routeStart);
  if (!roadPath || roadPath.length === 0) {
    return [parking, accessRoad, routeStart];
  }

  return [parking, accessRoad, ...roadPath.filter((point, index) => index > 0 || coordDistance(point, accessRoad) > 0.01)];
}

function roadPathAvoidingInitialReverse(tiles: Tile[][], start: Coord, goal: Coord, avoidFirstStep?: Coord | null) {
  if (!tiles[Math.round(start.y)]?.[Math.round(start.x)]?.road || !tiles[Math.round(goal.y)]?.[Math.round(goal.x)]?.road) {
    return null;
  }

  const startKey = coordKey(start);
  const goalKey = coordKey(goal);
  const avoidFirstKey = avoidFirstStep ? coordKey(avoidFirstStep) : null;
  const open = new Set<string>([startKey]);
  const cameFrom = new Map<string, string>();
  const coords = new Map<string, Coord>([[startKey, start]]);
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([[startKey, coordDistance(start, goal)]]);

  while (open.size > 0) {
    let currentKey = "";
    let bestScore = Number.POSITIVE_INFINITY;

    for (const candidate of open) {
      const score = fScore.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (score < bestScore) {
        currentKey = candidate;
        bestScore = score;
      }
    }

    const current = coords.get(currentKey);
    if (!current) {
      return null;
    }

    if (currentKey === goalKey) {
      const path: Coord[] = [current];
      let walkKey = currentKey;
      while (cameFrom.has(walkKey)) {
        walkKey = cameFrom.get(walkKey) as string;
        path.unshift(coords.get(walkKey) as Coord);
      }
      return path;
    }

    open.delete(currentKey);

    adjacentCoords(current).forEach((neighbor) => {
      const neighborKey = coordKey(neighbor);
      if (!tiles[neighbor.y]?.[neighbor.x]?.road) {
        return;
      }

      if (currentKey === startKey && avoidFirstKey && neighborKey === avoidFirstKey) {
        return;
      }

      coords.set(neighborKey, neighbor);
      const tentativeScore = (gScore.get(currentKey) ?? Number.POSITIVE_INFINITY) + coordDistance(current, neighbor);
      if (tentativeScore >= (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        return;
      }

      cameFrom.set(neighborKey, currentKey);
      gScore.set(neighborKey, tentativeScore);
      fScore.set(neighborKey, tentativeScore + coordDistance(neighbor, goal));
      open.add(neighborKey);
    });
  }

  return null;
}

function roadPathAvoidingTiles(
  tiles: Tile[][],
  start: Coord,
  goal: Coord,
  blockedKeys: Set<string>,
  avoidFirstStep?: Coord | null,
) {
  if (!tiles[Math.round(start.y)]?.[Math.round(start.x)]?.road || !tiles[Math.round(goal.y)]?.[Math.round(goal.x)]?.road) {
    return null;
  }

  const startKey = coordKey(start);
  const goalKey = coordKey(goal);
  const avoidFirstKey = avoidFirstStep ? coordKey(avoidFirstStep) : null;
  const open = new Set<string>([startKey]);
  const cameFrom = new Map<string, string>();
  const coords = new Map<string, Coord>([[startKey, start]]);
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([[startKey, coordDistance(start, goal)]]);

  while (open.size > 0) {
    let currentKey = "";
    let bestScore = Number.POSITIVE_INFINITY;

    for (const candidate of open) {
      const score = fScore.get(candidate) ?? Number.POSITIVE_INFINITY;
      if (score < bestScore) {
        currentKey = candidate;
        bestScore = score;
      }
    }

    const current = coords.get(currentKey);
    if (!current) {
      return null;
    }

    if (currentKey === goalKey) {
      const path: Coord[] = [current];
      let walkKey = currentKey;
      while (cameFrom.has(walkKey)) {
        walkKey = cameFrom.get(walkKey) as string;
        path.unshift(coords.get(walkKey) as Coord);
      }
      return path;
    }

    open.delete(currentKey);

    adjacentCoords(current).forEach((neighbor) => {
      const neighborKey = coordKey(neighbor);
      if (!tiles[neighbor.y]?.[neighbor.x]?.road) {
        return;
      }

      if (neighborKey !== goalKey && blockedKeys.has(neighborKey)) {
        return;
      }

      if (currentKey === startKey && avoidFirstKey && neighborKey === avoidFirstKey) {
        return;
      }

      coords.set(neighborKey, neighbor);
      const tentativeScore = (gScore.get(currentKey) ?? Number.POSITIVE_INFINITY) + coordDistance(current, neighbor);
      if (tentativeScore >= (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        return;
      }

      cameFrom.set(neighborKey, currentKey);
      gScore.set(neighborKey, tentativeScore);
      fScore.set(neighborKey, tentativeScore + coordDistance(neighbor, goal));
      open.add(neighborKey);
    });
  }

  return null;
}

function createDepotReturnPlan(state: GameState, bus: Bus) {
  return state.depots
    .map((depot, index) => {
      const accessRoad = getDepotAccessRoad(state.tiles, depot);
      const path = accessRoad ? findTransportPath(state.roadAlignments, { x: bus.x, y: bus.y }, accessRoad) : null;
      return path ? { depot, path: extendPathToDepotParking(path, state.tiles, depot, index) } : null;
    })
    .filter((plan): plan is { depot: BusDepot; path: Coord[] } => Boolean(plan))
    .sort((a, b) => a.path.length - b.path.length)[0] ?? null;
}

function depotFootprint(coord: Coord) {
  return [
    coord,
    { x: coord.x + 1, y: coord.y },
    { x: coord.x, y: coord.y + 1 },
    { x: coord.x + 1, y: coord.y + 1 },
  ];
}

function adjacentCoords(coord: Coord) {
  return [
    { x: coord.x + 1, y: coord.y },
    { x: coord.x - 1, y: coord.y },
    { x: coord.x, y: coord.y + 1 },
    { x: coord.x, y: coord.y - 1 },
  ];
}

function coordDistance(a: Coord, b: Coord) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function roundTerrainHeight(height: number) {
  return Math.max(MIN_TERRAIN_HEIGHT, Math.min(MAX_TERRAIN_HEIGHT, Math.round(height * 2) / 2));
}

function distanceToFootprint(tile: Coord, footprint: Coord[]) {
  return footprint.reduce(
    (best, point) => Math.min(best, Math.max(Math.abs(tile.x - point.x), Math.abs(tile.y - point.y))),
    Number.POSITIVE_INFINITY,
  );
}

function buildingPadTargetHeight(tiles: Tile[][], footprint: Coord[]) {
  const samples: number[] = [];
  const roadSamples: number[] = [];

  for (const point of footprint) {
    const tile = tiles[point.y]?.[point.x];
    if (tile) {
      samples.push(tile.height);
    }

    for (const adjacent of adjacentCoords(point)) {
      const adjacentTile = tiles[adjacent.y]?.[adjacent.x];
      if (adjacentTile?.road) {
        roadSamples.push(adjacentTile.height);
      }
    }
  }

  if (roadSamples.length > 0) {
    return Math.max(WATER_LEVEL + 1, roundTerrainHeight(roadSamples.reduce((total, height) => total + height, 0) / roadSamples.length));
  }

  if (samples.length === 0) {
    return WATER_LEVEL + 1;
  }

  return Math.max(WATER_LEVEL + 1, roundTerrainHeight(samples.reduce((total, height) => total + height, 0) / samples.length));
}

function applyBuildingEarthwork(tiles: Tile[][], footprint: Coord[], blendRadius = 2) {
  const footprintKeys = new Set(footprint.map(coordKey));
  const targetHeight = buildingPadTargetHeight(tiles, footprint);

  return tiles.map((row) =>
    row.map((tile) => {
      const distance = distanceToFootprint(tile, footprint);
      if (distance > blendRadius) {
        return tile;
      }

      if (footprintKeys.has(coordKey(tile))) {
        return {
          ...tile,
          height: targetHeight,
          type: "grass" as const,
        };
      }

      if (tile.road || tile.stopId || tile.depotId) {
        return tile;
      }

      const heightDelta = Math.abs(tile.height - targetHeight);
      const blend = Math.min(0.96, Math.max(0, 1 - distance / (blendRadius + 1)) * 0.88 + (heightDelta > TERRAFORM_STEP ? 0.16 : 0));
      const height = roundTerrainHeight(tile.height * (1 - blend) + targetHeight * blend);

      return {
        ...tile,
        height,
        type: tileTypeFromHeight(height),
      };
    }),
  );
}

function canPlaceDepot(tiles: Tile[][], coord: Coord) {
  const footprint = depotFootprint(coord);
  const clear = footprint.every((point) => {
    const tile = tiles[point.y]?.[point.x];
    return tile && tile.type === "grass" && !tile.road && !tile.stopId && !tile.depotId;
  });

  if (!clear) {
    return false;
  }

  return footprint.some((point) => findAdjacentRoad(tiles, point));
}

function canPlaceStop(tiles: Tile[][], coord: Coord) {
  const tile = tiles[coord.y]?.[coord.x];
  return Boolean(tile?.road && !tile.stopId && !tile.depotId);
}

function canTerraformTile(tile: Tile | undefined) {
  return Boolean(tile && !tile.road && !tile.stopId && !tile.depotId);
}

function isRoadProtectedTerrain(tiles: Tile[][], coord: Coord) {
  for (let y = coord.y - 1; y <= coord.y + 1; y += 1) {
    for (let x = coord.x - 1; x <= coord.x + 1; x += 1) {
      if (tiles[y]?.[x]?.road) {
        return true;
      }
    }
  }

  return false;
}

function canTerraformCandidate(tiles: Tile[][], tile: Tile | undefined) {
  return Boolean(tile && canTerraformTile(tile) && !isRoadProtectedTerrain(tiles, tile));
}

function terraformFalloff(center: Coord, coord: Coord, radius: number) {
  const dx = Math.abs(center.x - coord.x);
  const dy = Math.abs(center.y - coord.y);
  const distance = Math.max(dx, dy);

  if (distance === 0) {
    return 1;
  }

  if (distance <= radius) {
    return Math.max(0.25, 1 - distance / (radius + 1));
  }

  return 0;
}

function pushLog(state: GameState, text: string): Pick<GameState, "logs" | "nextLogId"> {
  const log: GameLog = { id: state.nextLogId, text };
  return {
    logs: [log, ...state.logs].slice(0, 5),
    nextLogId: state.nextLogId + 1,
  };
}

function pushDebug(
  state: GameState,
  tag: DebugEvent["tag"],
  message: string,
  data?: Record<string, unknown>,
): Pick<GameState, "debugEvents" | "nextDebugEventId"> {
  const event: DebugEvent = {
    id: state.nextDebugEventId,
    time: Date.now(),
    tag,
    message,
    data,
  };

  return {
    debugEvents: [event, ...state.debugEvents].slice(0, DEBUG_EVENT_LIMIT),
    nextDebugEventId: state.nextDebugEventId + 1,
  };
}

function debugCoord(coord: Coord | null | undefined) {
  return coord ? `${coord.x},${coord.y}` : null;
}

function debugCoords(points: Coord[]) {
  return points.map(debugCoord);
}

function stopWithPassengerCount(stop: BusStop, passengers: number) {
  const nextPassengers = Math.max(0, Math.min(99, Math.round(passengers)));
  const history = stop.waitHistory?.length ? stop.waitHistory : [stop.passengers];
  const nextHistory =
    history.at(-1) === nextPassengers ? history : [...history, nextPassengers].slice(-STOP_WAIT_HISTORY_LIMIT);

  return {
    ...stop,
    passengers: nextPassengers,
    waitHistory: nextHistory,
  };
}

function clampStopFarePercent(farePercent: number) {
  const safeFarePercent = Number.isFinite(farePercent) ? farePercent : DEFAULT_STOP_FARE_PERCENT;
  return Math.max(MIN_STOP_FARE_PERCENT, Math.min(MAX_STOP_FARE_PERCENT, Math.round(safeFarePercent / 5) * 5));
}

function clampStopAppeal(appeal: number) {
  const safeAppeal = Number.isFinite(appeal) ? appeal : DEFAULT_STOP_APPEAL;
  return Math.max(MIN_STOP_APPEAL, Math.min(MAX_STOP_APPEAL, Math.round(safeAppeal / 5) * 5));
}

function stopFarePercent(stop: BusStop) {
  return clampStopFarePercent(stop.farePercent ?? DEFAULT_STOP_FARE_PERCENT);
}

function stopFareMultiplier(stop: BusStop) {
  return stopFarePercent(stop) / 100;
}

function stopAppeal(stop: BusStop) {
  return clampStopAppeal(stop.appeal ?? DEFAULT_STOP_APPEAL);
}

function stopDemandMultiplier(stop: BusStop) {
  const appealFactor = stopAppeal(stop) / 100;
  const farePenalty = Math.max(0.25, 1.35 - stopFareMultiplier(stop));
  return appealFactor * farePenalty;
}

function passengerSpawnCount(stop: BusStop) {
  return Math.max(0, Math.min(8, Math.round(PASSENGERS_PER_SPAWN * stopDemandMultiplier(stop))));
}

function routeDistanceTiles(path: Coord[]) {
  return path.reduce((total, point, index) => {
    const previous = path[index - 1];
    return previous ? total + coordDistance(previous, point) : total;
  }, 0);
}

function passengerTripMultiplier(route: Route) {
  const distanceTiles = routeDistanceTiles(route.path);
  const travelSeconds = distanceTiles / BUS_SPEED_TILES_PER_SECOND;
  const distanceFactor = distanceTiles / PASSENGER_BASE_TRIP_TILES;
  const timeFactor = travelSeconds / PASSENGER_BASE_TRIP_SECONDS;
  const tripMultiplier = 0.5 + distanceFactor * 0.35 + timeFactor * 0.15;
  return Math.max(PASSENGER_MIN_TRIP_MULTIPLIER, Math.min(PASSENGER_MAX_TRIP_MULTIPLIER, tripMultiplier));
}

function passengerTripFarePerPassenger(route: Route, originStop: BusStop) {
  return Math.max(1, Math.round(DELIVERY_REWARD * stopFareMultiplier(originStop) * passengerTripMultiplier(route)));
}

function canAfford(state: GameState, cost: number) {
  return state.money >= cost;
}

function coordKey(coord: Coord) {
  return `${coord.x},${coord.y}`;
}

function findExistingRoadNodeId(alignments: RoadAlignment[], coord: Coord) {
  const key = coordKey(coord);
  for (const alignment of alignments) {
    const index = alignment.controlPoints.findIndex((point) => coordKey(point) === key);
    const nodeId = alignment.nodeIds?.[index];
    if (nodeId) {
      return nodeId;
    }
  }

  return null;
}

function confirmGameAction(message: string) {
  return typeof window === "undefined" || window.confirm(message);
}

function upsertTransportNodes(state: GameState, points: Coord[], nodeIds: string[]) {
  const nodesById = new Map(state.transportNodes.map((node) => [node.id, node]));

  points.forEach((point, index) => {
    const nodeId = nodeIds[index];
    if (!nodeId) {
      return;
    }

    nodesById.set(nodeId, { id: nodeId, x: point.x, y: point.y });
  });

  return [...nodesById.values()];
}

function pruneTransportNodes(state: GameState, alignments: RoadAlignment[]) {
  const usedNodeIds = new Set(alignments.flatMap((alignment) => alignment.nodeIds ?? []));
  return state.transportNodes.filter((node) => usedNodeIds.has(node.id));
}

function nextRoadNodeId(state: GameState) {
  const maxId = state.roadAlignments
    .flatMap((alignment) => alignment.nodeIds ?? [])
    .reduce((max, nodeId) => {
      const match = /^node-(\d+)$/.exec(nodeId);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);

  return `node-${maxId + 1}`;
}

function createRoadNodeIdFactory(state: GameState) {
  let nextId = Number(nextRoadNodeId(state).replace("node-", ""));

  return () => {
    const id = `node-${nextId}`;
    nextId += 1;
    return id;
  };
}

function createRoadNodeIds(state: GameState, points: Coord[]) {
  let nextId = Number(nextRoadNodeId(state).replace("node-", ""));
  return points.map((point) => {
    const existingId = findExistingRoadNodeId(state.roadAlignments, point);
    if (existingId) {
      return existingId;
    }

    const id = `node-${nextId}`;
    nextId += 1;
    return id;
  });
}

function distanceToSegment(point: Coord, start: Coord, end: Coord) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }

  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared));
  const projected = {
    x: start.x + dx * t,
    y: start.y + dy * t,
  };

  return Math.hypot(point.x - projected.x, point.y - projected.y);
}

function insertControlPoint(points: Coord[], coord: Coord) {
  if (points.some((point) => point.x === coord.x && point.y === coord.y)) {
    return points;
  }

  if (points.length < 2) {
    return [...points, coord];
  }

  let insertAt = 1;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = 1; index < points.length; index += 1) {
    const distance = distanceToSegment(coord, points[index - 1], points[index]);
    if (distance < bestDistance) {
      bestDistance = distance;
      insertAt = index;
    }
  }

  return [...points.slice(0, insertAt), coord, ...points.slice(insertAt)];
}

function insertControlNodeIds(points: Coord[], existingNodeIds: string[] | undefined, coord: Coord, nodeId: string) {
  const nodeIds = existingNodeIds ?? points.map((_, index) => `legacy-${index}`);
  if (points.some((point) => point.x === coord.x && point.y === coord.y)) {
    return nodeIds;
  }

  if (points.length < 2) {
    return [...nodeIds, nodeId];
  }

  let insertAt = 1;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let index = 1; index < points.length; index += 1) {
    const distance = distanceToSegment(coord, points[index - 1], points[index]);
    if (distance < bestDistance) {
      bestDistance = distance;
      insertAt = index;
    }
  }

  return [...nodeIds.slice(0, insertAt), nodeId, ...nodeIds.slice(insertAt)];
}

function sameControlSet(a: Coord[], b: Coord[]) {
  return a.map(coordKey).join("|") === b.map(coordKey).join("|");
}

function prepareRoadNetworkChange(state: GameState, rawPoints: Coord[], editingAlignmentId?: string) {
  const createNodeId = createRoadNodeIdFactory(state);
  const nodeIdsByCoord = new Map<string, string>();
  let roadAlignments = state.roadAlignments;
  let points = rawPoints;
  let plan = buildRoadPlan(state.tiles, points);

  if (!plan) {
    return null;
  }

  const crossingKeys = new Set<string>();
  for (const pathPoint of plan.path) {
    const key = coordKey(pathPoint);
    if (
      roadAlignments.some(
        (alignment) => alignment.id !== editingAlignmentId && alignment.path.some((point) => coordKey(point) === key),
      )
    ) {
      crossingKeys.add(key);
      const existingNodeId = findExistingRoadNodeId(roadAlignments, pathPoint);
      nodeIdsByCoord.set(key, existingNodeId ?? createNodeId());
    }
  }

  for (const key of crossingKeys) {
    const [x, y] = key.split(",").map(Number);
    const crossing = { x, y };
    points = insertControlPoint(points, crossing);
  }

  plan = buildRoadPlan(state.tiles, points);
  if (!plan) {
    return null;
  }

  for (const key of crossingKeys) {
    const [x, y] = key.split(",").map(Number);
    const crossing = { x, y };
    const nodeId = nodeIdsByCoord.get(key) ?? createNodeId();

    roadAlignments = roadAlignments.map((alignment) => {
      if (alignment.id === editingAlignmentId || !alignment.path.some((point) => coordKey(point) === key)) {
        return alignment;
      }

      const controlPoints = insertControlPoint(alignment.controlPoints, crossing);
      if (sameControlSet(controlPoints, alignment.controlPoints)) {
        return alignment;
      }

      const nodeIds = insertControlNodeIds(alignment.controlPoints, alignment.nodeIds, crossing, nodeId);
      const nextPlan = buildRoadPlan(state.tiles, controlPoints);
      return nextPlan ? { ...alignment, controlPoints, nodeIds, path: nextPlan.path } : alignment;
    });
  }

  const nodeIds = points.map((point) => {
    const key = coordKey(point);
    const existingId = findExistingRoadNodeId(roadAlignments, point) ?? nodeIdsByCoord.get(key);
    if (existingId) {
      return existingId;
    }

    const id = createNodeId();
    nodeIdsByCoord.set(key, id);
    return id;
  });

  return {
    plan,
    points,
    nodeIds,
    roadAlignments,
  };
}

type PreparedRoadChange = NonNullable<ReturnType<typeof prepareRoadNetworkChange>>;

function sameCoord(a: Coord | undefined, b: Coord | undefined) {
  return Boolean(a && b && coordKey(a) === coordKey(b));
}

function endpointUseCount(alignments: RoadAlignment[], coord: Coord) {
  const key = coordKey(coord);
  return alignments.reduce((count, alignment) => {
    const start = alignment.controlPoints[0];
    const end = alignment.controlPoints.at(-1);
    return count + (sameCoord(start, coord) ? 1 : 0) + (sameCoord(end, coord) ? 1 : 0);
  }, 0);
}

function hasRepeatedInteriorControls(points: Coord[]) {
  const seen = new Set<string>();
  return points.some((point, index) => {
    const key = coordKey(point);
    const isAllowedClosure = index === points.length - 1 && key === coordKey(points[0]);
    if (isAllowedClosure) {
      return false;
    }

    if (seen.has(key)) {
      return true;
    }

    seen.add(key);
    return false;
  });
}

function canMergeRoadControls(points: Coord[]) {
  return points.length >= 2 && !hasRepeatedInteriorControls(points);
}

function mergePreparedRoadIntoEndpoint(state: GameState, prepared: PreparedRoadChange) {
  const first = prepared.points[0];
  const last = prepared.points.at(-1);

  if (!first || !last) {
    return null;
  }

  for (const alignment of prepared.roadAlignments) {
    if (alignment.mode !== "road" || alignment.roadType !== "dirt" || alignment.controlPoints.length < 2) {
      continue;
    }

    const alignmentStart = alignment.controlPoints[0];
    const alignmentEnd = alignment.controlPoints.at(-1);
    const alignmentNodeIds = alignment.nodeIds ?? createRoadNodeIds(state, alignment.controlPoints);
    let controlPoints: Coord[] | null = null;
    let nodeIds: string[] | null = null;

    if (sameCoord(alignmentEnd, first)) {
      if (endpointUseCount(prepared.roadAlignments, first) > 1) {
        continue;
      }
      controlPoints = [...alignment.controlPoints, ...prepared.points.slice(1)];
      nodeIds = [...alignmentNodeIds, ...prepared.nodeIds.slice(1)];
    } else if (sameCoord(alignmentStart, last)) {
      if (endpointUseCount(prepared.roadAlignments, last) > 1) {
        continue;
      }
      controlPoints = [...prepared.points, ...alignment.controlPoints.slice(1)];
      nodeIds = [...prepared.nodeIds, ...alignmentNodeIds.slice(1)];
    } else if (sameCoord(alignmentStart, first)) {
      if (endpointUseCount(prepared.roadAlignments, first) > 1) {
        continue;
      }
      controlPoints = [...prepared.points.slice().reverse(), ...alignment.controlPoints.slice(1)];
      nodeIds = [...prepared.nodeIds.slice().reverse(), ...alignmentNodeIds.slice(1)];
    } else if (sameCoord(alignmentEnd, last)) {
      if (endpointUseCount(prepared.roadAlignments, last) > 1) {
        continue;
      }
      controlPoints = [...alignment.controlPoints, ...prepared.points.slice(0, -1).reverse()];
      nodeIds = [...alignmentNodeIds, ...prepared.nodeIds.slice(0, -1).reverse()];
    }

    if (!controlPoints || !nodeIds || !canMergeRoadControls(controlPoints)) {
      continue;
    }

    const plan = buildRoadPlan(state.tiles, controlPoints);
    if (!plan) {
      continue;
    }

    const mergedAlignment = {
      ...alignment,
      controlPoints,
      nodeIds,
      path: plan.path,
    } satisfies RoadAlignment;

    return {
      alignment: mergedAlignment,
      roadAlignments: prepared.roadAlignments.map((candidate) =>
        candidate.id === alignment.id ? mergedAlignment : candidate,
      ),
      merged: true,
    };
  }

  return null;
}

function mergeEndpointAlignments(state: GameState, alignments: RoadAlignment[]) {
  let nextAlignments = alignments;
  let changed = true;

  while (changed) {
    changed = false;

    for (let aIndex = 0; aIndex < nextAlignments.length && !changed; aIndex += 1) {
      const a = nextAlignments[aIndex];
      if (a.mode !== "road" || a.roadType !== "dirt" || a.controlPoints.length < 2) {
        continue;
      }

      for (let bIndex = aIndex + 1; bIndex < nextAlignments.length; bIndex += 1) {
        const b = nextAlignments[bIndex];
        if (b.mode !== a.mode || b.roadType !== a.roadType || b.controlPoints.length < 2) {
          continue;
        }

        const aStart = a.controlPoints[0];
        const aEnd = a.controlPoints.at(-1);
        const bStart = b.controlPoints[0];
        const bEnd = b.controlPoints.at(-1);
        const aNodeIds = a.nodeIds ?? createRoadNodeIds(state, a.controlPoints);
        const bNodeIds = b.nodeIds ?? createRoadNodeIds(state, b.controlPoints);
        let controlPoints: Coord[] | null = null;
        let nodeIds: string[] | null = null;

        if (aEnd && bStart && sameCoord(aEnd, bStart)) {
          if (endpointUseCount(nextAlignments, aEnd) > 2) {
            continue;
          }
          controlPoints = [...a.controlPoints, ...b.controlPoints.slice(1)];
          nodeIds = [...aNodeIds, ...bNodeIds.slice(1)];
        } else if (aStart && bEnd && sameCoord(aStart, bEnd)) {
          if (endpointUseCount(nextAlignments, aStart) > 2) {
            continue;
          }
          controlPoints = [...b.controlPoints, ...a.controlPoints.slice(1)];
          nodeIds = [...bNodeIds, ...aNodeIds.slice(1)];
        } else if (aStart && bStart && sameCoord(aStart, bStart)) {
          if (endpointUseCount(nextAlignments, aStart) > 2) {
            continue;
          }
          controlPoints = [...b.controlPoints.slice().reverse(), ...a.controlPoints.slice(1)];
          nodeIds = [...bNodeIds.slice().reverse(), ...aNodeIds.slice(1)];
        } else if (aEnd && bEnd && sameCoord(aEnd, bEnd)) {
          if (endpointUseCount(nextAlignments, aEnd) > 2) {
            continue;
          }
          controlPoints = [...a.controlPoints, ...b.controlPoints.slice(0, -1).reverse()];
          nodeIds = [...aNodeIds, ...bNodeIds.slice(0, -1).reverse()];
        }

        if (!controlPoints || !nodeIds || !canMergeRoadControls(controlPoints)) {
          continue;
        }

        const plan = buildRoadPlan(state.tiles, controlPoints);
        if (!plan) {
          continue;
        }

        const merged = {
          ...a,
          controlPoints,
          nodeIds,
          curveRadii: [],
          path: plan.path,
        } satisfies RoadAlignment;

        nextAlignments = nextAlignments
          .filter((_, index) => index !== aIndex && index !== bIndex)
          .concat(merged);
        changed = true;
        break;
      }
    }
  }

  return nextAlignments;
}

function commitRoadDraftChange(state: GameState, rawPoints: Coord[]) {
  const points = rawPoints.filter((point, index) => index === 0 || coordKey(point) !== coordKey(rawPoints[index - 1]));
  if (points.length < 2) {
    return {
      ...pushLog(state, "Roads need at least two points."),
      ...pushDebug(state, "road", "Road commit failed: too few controls", {
        rawPoints: debugCoords(rawPoints),
        controls: debugCoords(points),
      }),
    };
  }

  const prepared = prepareRoadNetworkChange(state, points);
  if (!prepared) {
    return {
      ...pushLog(state, "No valid road plan through those points."),
      ...pushDebug(state, "road", "Road commit failed: planner returned no path", {
        controls: debugCoords(points),
        selectedRoadAlignmentId: state.selectedRoadAlignmentId,
      }),
    };
  }

  const cost = prepared.plan.newRoads.length * COSTS.ROAD_PER_TILE;
  if (!canAfford(state, cost)) {
    return {
      ...pushLog(state, `Need $${cost.toLocaleString()} for that road plan.`),
      ...pushDebug(state, "road", "Road commit failed: insufficient funds", {
        cost,
        money: state.money,
        controls: debugCoords(prepared.points),
        newRoads: prepared.plan.newRoads.length,
      }),
    };
  }

  const earthwork = createRoadEarthworkPlan(state.tiles, prepared.plan.path, prepared.points);
  if (!earthwork.valid) {
    return {
      ...pushLog(
        state,
        `Road grade is too steep. Needs ${earthwork.maxDelta.toFixed(1)} height steps, limit is ${ROAD_EARTHWORK_LIMIT}.`,
      ),
      ...pushDebug(state, "road", "Road commit failed: grade too steep", {
        controls: debugCoords(prepared.points),
        pathLength: prepared.plan.path.length,
        maxDelta: earthwork.maxDelta,
        limit: ROAD_EARTHWORK_LIMIT,
      }),
    };
  }

  const merged = mergePreparedRoadIntoEndpoint(state, prepared);
  const alignmentId = merged?.alignment.id ?? `road-${state.roadAlignments.length + 1}`;
  const roadAlignments =
    merged?.roadAlignments ??
    [
      ...prepared.roadAlignments,
      {
        id: alignmentId,
        name: `Road ${state.roadAlignments.length + 1}`,
        mode: "road",
        controlPoints: prepared.points,
        nodeIds: prepared.nodeIds,
        path: prepared.plan.path,
        roadType: "dirt",
      } satisfies RoadAlignment,
    ];
  const normalizedRoadAlignments = mergeEndpointAlignments(state, roadAlignments);
  const endpointMergeCount = roadAlignments.length - normalizedRoadAlignments.length;
  const tiles = cloneTilesForRoadAlignments(applyRoadEarthwork(state.tiles, earthwork), normalizedRoadAlignments);
  const nodePoints = merged ? merged.alignment.controlPoints : prepared.points;
  const nodeIds = merged ? merged.alignment.nodeIds : prepared.nodeIds;
  const lastPointKey = prepared.points.at(-1) ? coordKey(prepared.points.at(-1) as Coord) : null;
  const selectedAlignmentId =
    normalizedRoadAlignments.find((alignment) => alignment.id === alignmentId)?.id ??
    normalizedRoadAlignments.find(
      (alignment) => lastPointKey && alignment.controlPoints.some((point) => coordKey(point) === lastPointKey),
    )?.id ??
    alignmentId;
  const stops = reconcileStopRoadAttachments(state.stops, normalizedRoadAlignments);
  const routes = recomputeTransportRoutes(tiles, normalizedRoadAlignments, state.routes, stops);

  return {
    money: state.money - cost,
    tiles,
    stops,
    roadAlignments: normalizedRoadAlignments,
    transportNodes: upsertTransportNodes(state, nodePoints, nodeIds),
    routes,
    buses: refreshBusesForRouteNetworkChange({ ...state, stops }, tiles, normalizedRoadAlignments, routes),
    roadDraftPoints: [],
    selectedRoadAlignmentId: selectedAlignmentId,
    selectedTool: "build-road" as const,
    selectedTile: prepared.points.at(-1) ?? state.selectedTile,
    ...pushLog(
      state,
      `${merged ? "Merged" : "Built"} ${prepared.plan.newRoads.length} road tiles for $${cost.toLocaleString()}.`,
    ),
    ...pushDebug(state, "road", merged ? "Road committed and merged into endpoint" : "Road committed", {
      alignmentId,
      selectedAlignmentId,
      controls: debugCoords(prepared.points),
      pathLength: prepared.plan.path.length,
      newRoads: prepared.plan.newRoads.length,
      cost,
      insertedCrossings: prepared.points.length - points.length,
      directEndpointMerge: Boolean(merged),
      endpointMergeCount,
      roadAlignmentsBefore: state.roadAlignments.length,
      roadAlignmentsAfter: normalizedRoadAlignments.length,
    }),
  };
}

function recomputeTransportRoutes(tiles: Tile[][], alignments: RoadAlignment[], routes: Route[], stops: BusStop[]) {
  return routes.map((route) => ({ ...route, path: computeRoutePath(tiles, alignments, stops, route.stopIds) ?? [] }));
}

function computeRoutePath(tiles: Tile[][], alignments: RoadAlignment[], stops: BusStop[], stopIds: string[]) {
  const stopRoads = stopIds.map((stopId) => {
    const stop = stops.find((candidate) => candidate.id === stopId);
    return stop ? getStopAccessRoad(tiles, stop) : null;
  });

  if (stopRoads.length < 2 || stopRoads.some((coord) => !coord)) {
    return null;
  }

  const path: Coord[] = [];
  for (let index = 1; index < stopRoads.length; index += 1) {
    const previousRoad = stopRoads[index - 1];
    const nextRoad = stopRoads[index];
    if (!previousRoad || !nextRoad) {
      return null;
    }
    const segment =
      findTransportPath(alignments, previousRoad, nextRoad) ??
      findRoadPath(tiles, previousRoad, nextRoad);
    if (!segment) {
      return null;
    }

    path.push(...(path.length > 0 ? segment.slice(1) : segment));
  }

  return path;
}

function currentBusRoadCoord(tiles: Tile[][], bus: Bus) {
  const coord = { x: Math.round(bus.x), y: Math.round(bus.y) };
  return tiles[coord.y]?.[coord.x]?.road ? coord : null;
}

function refreshBusesForRouteNetworkChange(
  state: GameState,
  tiles: Tile[][],
  alignments: RoadAlignment[],
  routes: Route[],
) {
  const networkState = { ...state, tiles, roadAlignments: alignments, routes };

  return state.buses.map((bus) => {
    if (
      bus.status !== "in-service" ||
      bus.depotPath ||
      bus.turnaroundPath ||
      (bus.dwellRemainingSeconds ?? 0) > 0 ||
      (bus.turningRemainingSeconds ?? 0) > 0
    ) {
      return bus;
    }

    const route = bus.routeId ? routes.find((candidate) => candidate.id === bus.routeId) : null;
    if (!route || route.path.length < 2) {
      return bus;
    }

    const activePath = activeBusPath(bus, routes);
    const atPathEnd = activePath.length > 1 && bus.pathIndex >= activePath.length - 1 && bus.progress >= 0.98;
    if (!bus.paused && !atPathEnd) {
      return bus;
    }

    const start = currentBusRoadCoord(tiles, bus);
    if (!start) {
      return bus;
    }

    const previous = activePath.at(Math.max(0, activePath.length - 2)) ?? null;
    const nextDirection = bus.paused ? (bus.direction === 1 ? -1 as const : 1 as const) : (bus.pendingDirection ?? bus.direction);
    const targetStop = targetStopForRouteDirection(state.stops, route, nextDirection);
    const path = planBusLegPath(networkState, route, nextDirection, start, previous, targetStop);
    if (!path || path.length < 2) {
      return bus;
    }

    return {
      ...bus,
      direction: nextDirection,
      legPath: path,
      pendingDirection: targetStop?.side ?? (nextDirection === bus.direction ? bus.pendingDirection : nextDirection),
      serviceSide: undefined,
      targetStopId: targetStop?.id,
      pathIndex: 0,
      progress: 0,
      paused: false,
      speed: Math.min(bus.speed, BUS_SPEED_TILES_PER_SECOND * 0.45),
    };
  });
}

function turnSlowdownFactor(path: Coord[], index: number) {
  const previous = path[index - 1];
  const current = path[index];
  const next = path[index + 1];
  if (!previous || !current || !next) {
    return 1;
  }

  const incoming = { x: current.x - previous.x, y: current.y - previous.y };
  const outgoing = { x: next.x - current.x, y: next.y - current.y };
  const incomingLength = Math.hypot(incoming.x, incoming.y);
  const outgoingLength = Math.hypot(outgoing.x, outgoing.y);
  if (incomingLength < 0.001 || outgoingLength < 0.001) {
    return 1;
  }

  const dot = (incoming.x * outgoing.x + incoming.y * outgoing.y) / (incomingLength * outgoingLength);
  const turnAmount = Math.max(0, 1 - Math.max(-1, Math.min(1, dot)));
  return Math.max(0.22, 1 - turnAmount * 0.62);
}

function targetBusSpeed(path: Coord[], pathIndex: number, progress: number) {
  let factor = turnSlowdownFactor(path, pathIndex);
  if (progress >= BUS_CURVE_LOOKAHEAD_PROGRESS) {
    factor = Math.min(factor, turnSlowdownFactor(path, pathIndex + 1));
  }

  return BUS_SPEED_TILES_PER_SECOND * factor;
}

function advanceBusOnPath(bus: Bus, path: Coord[], deltaSeconds: number) {
  const energy = bus.energy ?? bus.maxEnergy ?? 100;
  if (energy <= 0) {
    return { ...bus, energy: 0, speed: 0 };
  }

  const currentIndex = Math.max(0, Math.min(bus.pathIndex, path.length - 1));
  const nextIndex = Math.min(currentIndex + 1, path.length - 1);
  const current = path[currentIndex] ?? path[0];
  const next = path[nextIndex] ?? current;
  const distance = Math.max(1, Math.hypot(next.x - current.x, next.y - current.y));
  const targetSpeed = targetBusSpeed(path, currentIndex, bus.progress);
  const currentSpeed = bus.speed ?? 0;
  const acceleration = targetSpeed > currentSpeed ? BUS_ACCELERATION_TILES_PER_SECOND_SQUARED : BUS_BRAKE_TILES_PER_SECOND_SQUARED;
  const nextSpeed =
    targetSpeed > currentSpeed
      ? Math.min(targetSpeed, currentSpeed + acceleration * deltaSeconds)
      : Math.max(targetSpeed, currentSpeed - acceleration * deltaSeconds);
  const nextProgress = bus.progress + (deltaSeconds * nextSpeed) / distance;
  const nextEnergy = Math.max(0, energy - deltaSeconds * 0.04);

  if (nextProgress < 1) {
    return {
      ...bus,
      energy: nextEnergy,
      speed: nextSpeed,
      x: current.x + (next.x - current.x) * nextProgress,
      y: current.y + (next.y - current.y) * nextProgress,
      progress: nextProgress,
    };
  }

  if (nextIndex >= path.length - 1) {
    return {
      ...bus,
      energy: nextEnergy,
      speed: nextSpeed,
      x: next.x,
      y: next.y,
      pathIndex: nextIndex,
      progress: 1,
    };
  }

  return {
    ...bus,
    energy: nextEnergy,
    speed: nextSpeed,
    x: next.x,
    y: next.y,
    pathIndex: nextIndex,
    progress: 0,
  };
}

function advanceBus(bus: Bus, route: Route, deltaSeconds: number) {
  const path = activeBusPath(bus, [route]);
  return advanceBusOnPath(bus, path, deltaSeconds);
}

function activeBusPath(bus: Bus, routes: Route[]) {
  if (bus.turnaroundPath) {
    return bus.turnaroundPath;
  }

  if (bus.status === "to-depot" || bus.status === "leaving-depot") {
    return bus.depotPath ?? [];
  }

  if (bus.legPath && bus.legPath.length > 1) {
    return bus.legPath;
  }

  const route = bus.routeId ? routes.find((candidate) => candidate.id === bus.routeId) : null;
  if (!route) {
    return [];
  }

  return bus.direction === 1 ? route.path : [...route.path].reverse();
}

function roadIntersectionCoordKeys(alignments: RoadAlignment[]) {
  const idsByTile = new Map<string, Set<string>>();
  const visitsByTile = new Map<string, number>();

  for (const alignment of alignments) {
    const seenInAlignment = new Set<string>();
    for (const point of alignment.path) {
      const key = coordKey(point);
      visitsByTile.set(key, (visitsByTile.get(key) ?? 0) + 1);
      if (seenInAlignment.has(key)) {
        continue;
      }

      seenInAlignment.add(key);
      idsByTile.set(key, (idsByTile.get(key) ?? new Set()).add(alignment.id));
    }
  }

  return new Set(
    [...visitsByTile.keys()].filter((key) => (idsByTile.get(key)?.size ?? 0) > 1 || (visitsByTile.get(key) ?? 0) > 1),
  );
}

function trafficConflictCoordKeys(tiles: Tile[][], alignments: RoadAlignment[], stops: BusStop[], depots: BusDepot[]) {
  const keys = roadIntersectionCoordKeys(alignments);
  stops.forEach((stop) => {
    const accessRoad = getStopAccessRoad(tiles, stop);
    if (accessRoad) {
      keys.add(coordKey(accessRoad));
    }
  });
  depots.forEach((depot) => {
    const accessRoad = getDepotAccessRoad(tiles, depot);
    if (accessRoad) {
      keys.add(coordKey(accessRoad));
    }
  });
  return keys;
}

function busPathHeading(bus: Bus, path: Coord[]) {
  if (path.length < 2) {
    return { x: 0, y: 0 };
  }

  const currentIndex = Math.max(0, Math.min(bus.pathIndex, path.length - 1));
  const current = path[currentIndex];
  const next = path[Math.min(path.length - 1, currentIndex + 1)];
  const previous = path[Math.max(0, currentIndex - 1)];
  const dx = next && coordKey(next) !== coordKey(current) ? next.x - current.x : current.x - previous.x;
  const dy = next && coordKey(next) !== coordKey(current) ? next.y - current.y : current.y - previous.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}

function isTooCloseToAnotherBus(candidate: Bus, candidatePath: Coord[], buses: Bus[], routes: Route[]) {
  const candidateHeading = busPathHeading(candidate, candidatePath);

  return buses.some((other) => {
    if (other.id === candidate.id || other.status === "in-depot") {
      return false;
    }

    const distance = coordDistance(candidate, other);
    const otherPath = activeBusPath(other, routes);
    const otherHeading = busPathHeading(other, otherPath);
    const headingDot = candidateHeading.x * otherHeading.x + candidateHeading.y * otherHeading.y;
    const sameRouteFlow = Boolean(candidate.routeId && candidate.routeId === other.routeId && candidate.direction === other.direction);
    const sameFlow = headingDot > 0.35 || sameRouteFlow;
    const otherDx = other.x - candidate.x;
    const otherDy = other.y - candidate.y;
    const otherIsAhead = otherDx * candidateHeading.x + otherDy * candidateHeading.y > -0.04;

    if (distance < BUS_MIN_COLLISION_DISTANCE_TILES) {
      return sameFlow && otherIsAhead;
    }

    if (distance >= BUS_MIN_FOLLOW_DISTANCE_TILES) {
      return false;
    }

    return sameFlow && otherIsAhead;
  });
}

function trafficKeyForPathIndex(path: Coord[], index: number, conflictCoordKeys: Set<string>) {
  const clampedIndex = Math.max(0, Math.min(path.length - 1, index));
  const point = path[clampedIndex];
  if (!point) {
    return null;
  }

  const key = coordKey(point);
  if (!conflictCoordKeys.has(key)) {
    return null;
  }

  return `conflict:${key}`;
}

function reserveTimedConflictKeys(bus: Bus, path: Coord[], conflictCoordKeys: Set<string>, keys: Set<string>) {
  const currentIndex = Math.max(0, Math.min(bus.pathIndex, path.length - 1));
  const currentKey = trafficKeyForPathIndex(path, currentIndex, conflictCoordKeys);
  const atRouteEnd = currentIndex >= path.length - 1;

  if (currentKey && (atRouteEnd || bus.progress <= BUS_CONFLICT_EXIT_PROGRESS)) {
    keys.add(currentKey);
  }

  const nextKey = trafficKeyForPathIndex(path, currentIndex + 1, conflictCoordKeys);
  if (nextKey && bus.progress >= BUS_CONFLICT_APPROACH_PROGRESS) {
    keys.add(nextKey);
  }
}

function projectedBusTrafficKeys(bus: Bus, path: Coord[], conflictCoordKeys: Set<string>) {
  const keys = new Set<string>();

  if (path.length > 1) {
    const currentIndex = Math.max(0, Math.min(bus.pathIndex, path.length - 1));
    const currentPoint = path[currentIndex];
    if (currentPoint && ((bus.dwellRemainingSeconds ?? 0) > 0 || (bus.turningRemainingSeconds ?? 0) > 0)) {
      keys.add(`bay:${coordKey(currentPoint)}`);
    }

    reserveTimedConflictKeys(bus, path, conflictCoordKeys, keys);
  } else {
    keys.add(`bay:${coordKey({ x: Math.round(bus.x), y: Math.round(bus.y) })}`);
  }

  return keys;
}

function canOccupyTrafficKeys(keys: Set<string>, reserved: Map<string, string>, busId: string) {
  for (const key of keys) {
    const occupant = reserved.get(key);
    if (occupant && occupant !== busId) {
      return false;
    }
  }

  return true;
}

function reserveTrafficKeys(keys: Set<string>, reserved: Map<string, string>, busId: string) {
  keys.forEach((key) => reserved.set(key, busId));
}

function waitBusInTraffic(bus: Bus) {
  return {
    ...bus,
    energy: Math.max(0, bus.energy - 0.004),
    speed: Math.max(0, bus.speed - BUS_BRAKE_TILES_PER_SECOND_SQUARED * 0.1),
  };
}

function busExchangeAtStop(bus: Bus, route: Route, stops: BusStop[]) {
  const targetStopId = bus.targetStopId ?? (bus.direction === 1 ? route.stopIds[1] : route.stopIds[0]);
  const targetStop = stops.find((stop) => stop.id === targetStopId);
  if (!targetStop || targetStop.side !== (bus.serviceSide ?? bus.direction)) {
    return { loaded: 0, unloaded: 0, canServe: false };
  }

  const unloaded = bus.passengers;
  const loaded = Math.min(BUS_CAPACITY, targetStop.passengers);
  return { loaded, unloaded, canServe: true };
}

function busDwellSecondsForExchange(loaded: number, unloaded: number) {
  const passengerWork = loaded + unloaded;
  return Math.max(0.8, BUS_DWELL_BASE_SECONDS + passengerWork * BUS_DWELL_SECONDS_PER_PASSENGER);
}

function roadNeighborCount(tiles: Tile[][], coord: Coord) {
  return adjacentCoords(coord).filter((candidate) => tiles[candidate.y]?.[candidate.x]?.road).length;
}

function findTurnaroundPathFromRouteEnd(tiles: Tile[][], route: Route, bus: Bus) {
  const path = bus.direction === 1 ? route.path : [...route.path].reverse();
  const end = path.at(-1);
  if (!end) {
    return null;
  }

  if (roadNeighborCount(tiles, end) <= 1) {
    return null;
  }

  const previous = path.at(-2);
  const blockedRouteKeys = new Set(path.slice(0, -1).map(coordKey));
  const queue: Coord[][] = [];
  const visited = new Set<string>([coordKey(end)]);
  const firstSteps = adjacentCoords(end).filter((candidate) => {
    const key = coordKey(candidate);
    const tile = tiles[candidate.y]?.[candidate.x];
    return Boolean(tile?.road && !blockedRouteKeys.has(key) && (!previous || key !== coordKey(previous)));
  });

  firstSteps.forEach((candidate) => {
    visited.add(coordKey(candidate));
    queue.push([end, candidate]);
  });

  while (queue.length > 0) {
    const candidatePath = queue.shift() as Coord[];
    const current = candidatePath.at(-1) as Coord;
    if (roadNeighborCount(tiles, current) <= 1) {
      return candidatePath;
    }

    adjacentCoords(current).forEach((candidate) => {
      const key = coordKey(candidate);
      if (visited.has(key) || blockedRouteKeys.has(key) || !tiles[candidate.y]?.[candidate.x]?.road) {
        return;
      }

      visited.add(key);
      queue.push([...candidatePath, candidate]);
    });
  }

  return null;
}

function findLoopBackToRoadTile(tiles: Tile[][], start: Coord, avoidFirstStep?: Coord | null) {
  if (!tiles[start.y]?.[start.x]?.road) {
    return null;
  }

  const startKey = coordKey(start);
  const avoidFirstKey = avoidFirstStep ? coordKey(avoidFirstStep) : null;
  const queue: Coord[][] = [];
  const visited = new Set<string>();

  adjacentCoords(start).forEach((candidate) => {
    const key = coordKey(candidate);
    if (!tiles[candidate.y]?.[candidate.x]?.road || key === avoidFirstKey) {
      return;
    }

    queue.push([start, candidate]);
    visited.add(key);
  });

  while (queue.length > 0) {
    const path = queue.shift() as Coord[];
    const current = path.at(-1) as Coord;

    for (const candidate of adjacentCoords(current)) {
      const key = coordKey(candidate);
      if (!tiles[candidate.y]?.[candidate.x]?.road) {
        continue;
      }

      if (key === startKey) {
        return path.length >= 3 ? [...path, start] : null;
      }

      if (visited.has(key)) {
        continue;
      }

      visited.add(key);
      queue.push([...path, candidate]);
    }
  }

  return null;
}

function canTurnAtRoadEnd(tiles: Tile[][], coord: Coord | undefined) {
  return Boolean(coord && tiles[coord.y]?.[coord.x]?.road && roadNeighborCount(tiles, coord) <= 1);
}

function turnBusAtRouteEnd(bus: Bus) {
  return {
    ...bus,
    direction: bus.direction === 1 ? -1 as const : 1 as const,
    pathIndex: 0,
    progress: 0,
    speed: 0,
    turnFromDirection: bus.direction,
    turningRemainingSeconds: BUS_TURNAROUND_SECONDS,
    turningDurationSeconds: BUS_TURNAROUND_SECONDS,
    paused: false,
    pendingDirection: undefined,
    serviceSide: undefined,
    targetStopId: undefined,
    dwellRemainingSeconds: undefined,
    dwellDurationSeconds: undefined,
  };
}

function planNextRouteLeg(state: GameState, route: Route, bus: Bus, currentStopId?: string | null) {
  const currentPath = activeBusPath(bus, [route]);
  const currentEnd = currentPath.at(-1) ?? { x: Math.round(bus.x), y: Math.round(bus.y) };
  const previousRoad = currentPath.at(-2) ?? null;
  const nextTarget = nextRouteTargetAfterStop(state.stops, route, bus, currentStopId);
  if (!nextTarget) {
    return null;
  }

  const gpsPath = planBusLegPath(state, route, nextTarget.direction, currentEnd, previousRoad, nextTarget.stop);

  if (!gpsPath || gpsPath.length <= 1) {
    return null;
  }

  return {
    ...bus,
    direction: nextTarget.direction,
    pendingDirection: nextTarget.stop.side,
    serviceSide: undefined,
    targetStopId: nextTarget.stop.id,
    legPath: gpsPath,
    pathIndex: 0,
    progress: 0,
    speed: Math.min(bus.speed, BUS_SPEED_TILES_PER_SECOND * 0.55),
    paused: false,
  };
}

function planStopSideCorrectionLoop(state: GameState, route: Route, bus: Bus) {
  const targetStopId = bus.targetStopId ?? (bus.direction === 1 ? route.stopIds[1] : route.stopIds[0]);
  const targetStop = state.stops.find((stop) => stop.id === targetStopId);
  if (!targetStop) {
    return null;
  }

  const currentPath = activeBusPath(bus, [route]);
  const currentEnd = currentPath.at(-1) ?? { x: Math.round(bus.x), y: Math.round(bus.y) };
  const previousRoad = currentPath.at(-2) ?? null;
  const targetRoad = getStopAccessRoad(state.tiles, targetStop);
  if (!targetRoad || coordKey(currentEnd) !== coordKey(targetRoad)) {
    return null;
  }

  const loopPath = findLoopBackToRoadTile(state.tiles, currentEnd, previousRoad);
  if (!loopPath || loopPath.length <= 3) {
    return null;
  }

  return {
    ...bus,
    pendingDirection: targetStop.side,
    serviceSide: undefined,
    targetStopId: targetStop.id,
    legPath: loopPath,
    pathIndex: 0,
    progress: 0,
    speed: Math.min(bus.speed, BUS_SPEED_TILES_PER_SECOND * 0.45),
    paused: false,
  };
}

function sendBusToTurnaroundEnd(bus: Bus, path: Coord[]) {
  if (path.length <= 1) {
    return turnBusAtRouteEnd({ ...bus, turnaroundPath: undefined, turnaroundReturning: undefined });
  }

  return {
    ...bus,
    turnaroundPath: path,
    turnaroundReturning: false,
    pendingDirection: undefined,
    serviceSide: undefined,
    targetStopId: undefined,
    pathIndex: 0,
    progress: 0,
    speed: Math.min(bus.speed, BUS_SPEED_TILES_PER_SECOND * 0.45),
    paused: false,
    dwellRemainingSeconds: undefined,
    dwellDurationSeconds: undefined,
  };
}

function holdBusAtBlockedRouteEnd(bus: Bus) {
  return {
    ...bus,
    speed: 0,
    paused: true,
    dwellRemainingSeconds: undefined,
    dwellDurationSeconds: undefined,
  };
}

function serviceBusAtStop(
  bus: Bus,
  route: Route,
  stops: BusStop[],
): { bus: Bus; stops: BusStop[]; delivered: number; fareMultiplier: number; farePerPassenger: number; servedStopId: string | null } {
  const targetStopId = bus.targetStopId ?? (bus.direction === 1 ? route.stopIds[1] : route.stopIds[0]);
  const targetStop = stops.find((stop) => stop.id === targetStopId);
  if (!targetStop || targetStop.side !== (bus.serviceSide ?? bus.direction)) {
    return {
      bus,
      stops,
      delivered: 0,
      fareMultiplier: bus.fareMultiplier ?? 1,
      farePerPassenger: bus.tripFarePerPassenger ?? DELIVERY_REWARD,
      servedStopId: null,
    };
  }

  const delivered = bus.passengers;
  const deliveredFareMultiplier = bus.fareMultiplier ?? 1;
  const deliveredFarePerPassenger = bus.tripFarePerPassenger ?? Math.round(DELIVERY_REWARD * deliveredFareMultiplier);
  let loaded = 0;

  const updatedStops = stops.map((stop) => {
    if (stop.id !== targetStopId) {
      return stop;
    }

    loaded = Math.min(BUS_CAPACITY, stop.passengers);
    return stopWithPassengerCount(stop, stop.passengers - loaded);
  });

  const boardedFareMultiplier = loaded > 0 ? stopFareMultiplier(targetStop) : 1;
  const boardedFarePerPassenger = loaded > 0 ? passengerTripFarePerPassenger(route, targetStop) : undefined;

  return {
    bus: {
      ...bus,
      passengers: loaded,
      fareMultiplier: boardedFareMultiplier,
      tripFarePerPassenger: boardedFarePerPassenger,
      serviceSide: undefined,
      targetStopId: undefined,
      dwellRemainingSeconds: undefined,
      dwellDurationSeconds: undefined,
    },
    stops: updatedStops,
    delivered,
    fareMultiplier: deliveredFareMultiplier,
    farePerPassenger: deliveredFarePerPassenger,
    servedStopId: targetStopId,
  };
}

function routeEndpointForDirection(route: Route, direction: 1 | -1) {
  return direction === 1 ? route.path[0] : route.path[route.path.length - 1];
}

function routeTargetForDirection(route: Route, direction: 1 | -1) {
  return direction === 1 ? route.path[route.path.length - 1] : route.path[0];
}

function targetStopForRouteDirection(stops: BusStop[], route: Route, direction: 1 | -1) {
  const fallbackIndex = direction === 1 ? Math.min(1, route.stopIds.length - 1) : Math.max(0, route.stopIds.length - 2);
  const targetStopId = route.stopIds[fallbackIndex];
  return stops.find((stop) => stop.id === targetStopId) ?? null;
}

function nextRouteTargetAfterStop(stops: BusStop[], route: Route, bus: Bus, currentStopId?: string | null) {
  if (route.stopIds.length < 2) {
    return null;
  }

  const resolvedCurrentStopId =
    currentStopId ?? bus.targetStopId ?? (bus.direction === 1 ? route.stopIds[1] : route.stopIds[route.stopIds.length - 2]);
  const currentIndex = Math.max(0, route.stopIds.indexOf(resolvedCurrentStopId));
  const nextDirection = bus.direction;
  const nextIndex = (currentIndex + nextDirection + route.stopIds.length) % route.stopIds.length;

  const stop = stops.find((candidate) => candidate.id === route.stopIds[nextIndex]);
  return stop ? { stop, direction: nextDirection } : null;
}

function planBusLegPath(
  state: GameState,
  route: Route,
  direction: 1 | -1,
  start: Coord,
  avoidFirstStep?: Coord | null,
  targetStop?: BusStop | null,
) {
  const routeTarget = routeTargetForDirection(route, direction);
  const target = targetStop ? getStopAccessRoad(state.tiles, targetStop) : routeTarget;
  if (!target) {
    return null;
  }

  const resolvedTargetStop = targetStop ?? targetStopForRouteDirection(state.stops, route, direction);
  const sideAwarePath = resolvedTargetStop ? planPathToStopServiceSide(state, start, resolvedTargetStop, avoidFirstStep) : null;
  if (sideAwarePath) {
    return sideAwarePath;
  }

  const nonReversingPath = roadPathAvoidingInitialReverse(state.tiles, start, target, avoidFirstStep);
  if (nonReversingPath) {
    return nonReversingPath;
  }

  if (avoidFirstStep) {
    return null;
  }

  return findTransportPath(state.roadAlignments, start, target) ?? findRoadPath(state.tiles, start, target);
}

function stopServiceApproachRoad(state: Pick<GameState, "roadAlignments">, stop: BusStop) {
  const alignment =
    state.roadAlignments.find((candidate) => candidate.id === stop.roadAlignmentId) ??
    roadAlignmentForCoord(state.roadAlignments, stop, stop.roadAlignmentId);
  if (!alignment || alignment.path.length < 2) {
    return null;
  }

  const stopIndex = nearestPathIndex(alignment.path, stop);
  const approachIndex = stop.side === 1 ? stopIndex - 1 : stopIndex + 1;
  return alignment.path[Math.max(0, Math.min(alignment.path.length - 1, approachIndex))] ?? null;
}

function planPathToStopServiceSide(
  state: Pick<GameState, "tiles" | "roadAlignments">,
  start: Coord,
  stop: BusStop,
  avoidFirstStep?: Coord | null,
) {
  const stopRoad = getStopAccessRoad(state.tiles, stop);
  const approachRoad = stopServiceApproachRoad(state, stop);
  if (!stopRoad || !approachRoad || coordKey(approachRoad) === coordKey(stopRoad)) {
    return null;
  }

  const blockedKeys = new Set<string>([coordKey(stopRoad)]);
  const approachPath = roadPathAvoidingTiles(state.tiles, start, approachRoad, blockedKeys, avoidFirstStep);
  if (!approachPath || approachPath.length === 0) {
    return null;
  }

  const last = approachPath.at(-1);
  if (!last || coordDistance(last, stopRoad) > 1.01) {
    return null;
  }

  return [...approachPath, stopRoad];
}

function removeBusChange(state: GameState, busId: string) {
  const bus = state.buses.find((candidate) => candidate.id === busId);
  if (!bus) {
    return { ...pushLog(state, "Could not find that bus.") };
  }

  const route = state.routes.find((candidate) => candidate.id === bus.routeId);
  const routeLabel = route ? route.name : "none";
  if (!confirmGameAction(`Remove ${bus.id}?\nLinked route: ${routeLabel}`)) {
    return { ...pushLog(state, "Bus removal cancelled.") };
  }

  return {
	    buses: state.buses.filter((candidate) => candidate.id !== busId),
	    selectedBusId: state.selectedBusId === busId ? null : state.selectedBusId,
	    openBusPanelIds: state.openBusPanelIds.filter((candidate) => candidate !== busId),
	    busCameraFollowId: state.busCameraFollowId === busId ? null : state.busCameraFollowId,
	    busLocateRequest: state.busLocateRequest?.busId === busId ? null : state.busLocateRequest,
	    busCameraViewport: state.busCameraFollowId === busId ? null : state.busCameraViewport,
	    busCameraViewports: Object.fromEntries(
	      Object.entries(state.busCameraViewports).filter(([candidateBusId]) => candidateBusId !== busId),
	    ),
	    ...pushLog(state, `Removed ${bus.id}.`),
	  };
}

function removeStopChange(state: GameState, stopId: string) {
  const stop = state.stops.find((candidate) => candidate.id === stopId);
  if (!stop) {
    return { ...pushLog(state, "Could not find that stop.") };
  }

  const linkedRoutes = state.routes.filter((route) => route.stopIds.includes(stopId));
  const linkedRouteIds = new Set(linkedRoutes.map((route) => route.id));
  const linkedBuses = state.buses.filter((bus) => bus.routeId && linkedRouteIds.has(bus.routeId));
  const routeLabel = linkedRoutes.map((route) => route.name).join(", ") || "none";
  const busLabel = linkedBuses.map((bus) => bus.id).join(", ") || "none";

  if (!confirmGameAction(`Remove ${stop.name}?\nLinked routes: ${routeLabel}\nLinked buses: ${busLabel}`)) {
    return { ...pushLog(state, "Stop removal cancelled.") };
  }

  const routes = state.routes.filter((route) => !linkedRouteIds.has(route.id));
  const buses = state.buses.filter((bus) => !bus.routeId || !linkedRouteIds.has(bus.routeId));

  return {
    stops: state.stops.filter((candidate) => candidate.id !== stopId),
    routes,
    buses,
    tiles: cloneTilesWithChange(state.tiles, stop, { stopId: undefined }),
	    routeDraftStopIds: state.routeDraftStopIds.filter((candidate) => candidate !== stopId),
	    selectedRouteId: state.selectedRouteId && linkedRouteIds.has(state.selectedRouteId) ? null : state.selectedRouteId,
	    selectedTile:
      state.selectedTile && state.selectedTile.x === stop.x && state.selectedTile.y === stop.y ? null : state.selectedTile,
    selectedBusId: buses.some((bus) => bus.id === state.selectedBusId) ? state.selectedBusId : null,
    ...pushLog(state, `Removed ${stop.name}${linkedRoutes.length ? ` and ${linkedRoutes.length} linked route(s)` : ""}.`),
  };
}

function buildBusStopChange(state: GameState, coord: Coord, roadAlignmentId?: string | null) {
  if (!canPlaceStop(state.tiles, coord)) {
    const tile = state.tiles[coord.y]?.[coord.x];
    return {
      ...pushLog(state, "Bus stops need an unused road tile."),
      ...pushDebug(state, "stop", "Stop build failed: target is not an unused road tile", {
        coord: debugCoord(coord),
        tile: tile
          ? { type: tile.type, road: tile.road, stopId: tile.stopId ?? null, depotId: tile.depotId ?? null }
          : null,
      }),
    };
  }

  if (!canAfford(state, COSTS.BUS_STOP)) {
    return {
      ...pushLog(state, "Not enough money for a bus stop."),
      ...pushDebug(state, "stop", "Stop build failed: insufficient funds", {
        coord: debugCoord(coord),
        cost: COSTS.BUS_STOP,
        money: state.money,
      }),
    };
  }

  const id = `stop-${state.stops.length + 1}`;
  const stop: BusStop = attachStopToRoad({
    id,
    name: `Stop ${state.stops.length + 1}`,
    x: coord.x,
    y: coord.y,
    side: 1,
    passengers: 8,
    farePercent: DEFAULT_STOP_FARE_PERCENT,
    appeal: DEFAULT_STOP_APPEAL,
    waitHistory: [8],
  }, state.roadAlignments, roadAlignmentId);

  return {
    money: state.money - COSTS.BUS_STOP,
    stops: [...state.stops, stop],
    tiles: cloneTilesWithChange(state.tiles, coord, { stopId: id }),
    selectedTile: coord,
    ...pushLog(state, `${stop.name} opened with 8 passengers waiting.`),
    ...pushDebug(state, "stop", "Stop built", {
      stopId: id,
      coord: debugCoord(coord),
      roadAlignmentId: stop.roadAlignmentId ?? null,
      roadPathFraction: stop.roadPathFraction ?? null,
      side: stop.side,
      totalStops: state.stops.length + 1,
    }),
  };
}

function removeDepotChange(state: GameState, depotId: string) {
  const depot = state.depots.find((candidate) => candidate.id === depotId);
  if (!depot) {
    return { ...pushLog(state, "Could not find that depot.") };
  }

  const totalCapacity = state.depots.reduce(
    (capacity, candidate) => capacity + (candidate.id === depotId ? 0 : candidate.capacity),
    0,
  );
  const overflow = Math.max(0, state.buses.length - totalCapacity);
  const overflowText = overflow > 0 ? `\nThis will also remove ${overflow} bus(es) over capacity.` : "";

  if (!confirmGameAction(`Remove ${depot.name}?\nBus slots after removal: ${totalCapacity}${overflowText}`)) {
    return { ...pushLog(state, "Depot removal cancelled.") };
  }

  const selectedTileKey = state.selectedTile ? coordKey(state.selectedTile) : null;

  return {
    depots: state.depots.filter((candidate) => candidate.id !== depotId),
    buses: overflow > 0 ? state.buses.slice(0, totalCapacity) : state.buses,
    tiles: cloneTilesWithoutDepot(state.tiles, depot),
    selectedBusId: state.buses.slice(0, totalCapacity).some((bus) => bus.id === state.selectedBusId)
      ? state.selectedBusId
      : null,
    selectedTile:
      selectedTileKey && depotFootprint(depot).some((point) => coordKey(point) === selectedTileKey)
        ? null
        : state.selectedTile,
    ...pushLog(state, `Removed ${depot.name}.`),
  };
}

type StarterGameState = Pick<
  GameState,
  | "money"
  | "tiles"
  | "terrainPreviewTiles"
  | "terrainUndoStack"
  | "selectedTool"
  | "hoveredTile"
  | "selectedTile"
	  | "selectedRoadAlignmentId"
	  | "selectedRouteId"
	  | "selectedBusId"
	  | "openBusPanelIds"
	  | "showGrid"
	  | "showShadows"
	  | "busCameraFollowId"
	  | "busLocateRequest"
	  | "busCameraViewport"
	  | "busCameraViewports"
	  | "terraformBrushSize"
  | "terraformIntensity"
  | "roadDraftPoints"
  | "transportNodes"
  | "roadAlignments"
  | "routeDraftStopIds"
  | "stops"
  | "depots"
  | "cities"
  | "industries"
  | "routes"
	  | "buses"
	  | "worldSeed"
	  | "worldSize"
	  | "worldBounds"
	  | "logs"
  | "debugEvents"
  | "passengerSpawnTimer"
  | "nextLogId"
  | "nextDebugEventId"
>;

function isTerrainTool(tool: Tool) {
  return tool === "terrain";
}

function clampTerraformBrushSize(size: number) {
  return Math.max(0, Math.min(8, Math.round(size)));
}

function clampTerraformIntensity(intensity: number) {
  return Math.max(1, Math.min(24, Math.round(intensity * 2) / 2));
}

function createTerraformTiles(tiles: Tile[][], coord: Coord, radius: number, delta: number) {
  const tile = tiles[coord.y]?.[coord.x];
  if (!canTerraformTile(tile)) {
    return null;
  }

  return tiles.map((row) =>
    row.map((candidate) => {
      const falloff = terraformFalloff(coord, candidate, radius);
      if (falloff <= 0 || !canTerraformCandidate(tiles, candidate)) {
        return candidate;
      }

      const height = Math.max(
        MIN_TERRAIN_HEIGHT,
        Math.min(MAX_TERRAIN_HEIGHT, Math.round((candidate.height + delta * falloff) * 2) / 2),
      );
      return {
        ...candidate,
        height,
        type: tileTypeFromHeight(height),
      };
    }),
  );
}

function createFlattenTiles(tiles: Tile[][], coord: Coord, radius: number, intensity: number) {
  const tile = tiles[coord.y]?.[coord.x];
  if (!canTerraformTile(tile)) {
    return null;
  }

  const targetHeight = tile.height;
  return tiles.map((row) =>
    row.map((candidate) => {
      const dx = Math.abs(candidate.x - coord.x);
      const dy = Math.abs(candidate.y - coord.y);
      const distance = Math.max(dx, dy);
      if (distance > radius || !canTerraformCandidate(tiles, candidate)) {
        return candidate;
      }

      const delta = targetHeight - candidate.height;
      const falloff = terraformFalloff(coord, candidate, radius);
      const maxChange = intensity * falloff;
      const height =
        Math.abs(delta) <= maxChange
          ? targetHeight
          : Math.round((candidate.height + Math.sign(delta) * maxChange) * 2) / 2;

      return {
        ...candidate,
        height,
        type: tileTypeFromHeight(height),
      };
    }),
  );
}

function createTerrainPreview(
  state: Pick<GameState, "tiles" | "selectedTool" | "terraformBrushSize" | "terraformIntensity">,
  coord: Coord | null,
) {
  return null;
}

function forceStarterGround(tiles: Tile[][]) {
  const bounds = worldBoundsFromTiles(tiles);
  return tiles.map((row) =>
    row.map((tile) => {
      const inStarterBasin =
        tile.x >= Math.floor(bounds.width * 0.14) &&
        tile.x <= Math.ceil(bounds.width * 0.86) &&
        tile.y >= Math.floor(bounds.height * 0.14) &&
        tile.y <= Math.ceil(bounds.height * 0.86);

      if (!inStarterBasin) {
        return tile;
      }

      const height = Math.max(tile.height, WATER_LEVEL + 1);
      return { ...tile, height, type: tileTypeFromHeight(height) };
    }),
  );
}

function hashSeed(seed: string) {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function createSeedRandom(seedText: string) {
  let state = hashSeed(seedText) || 1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 2246822519);
    state = Math.imul(state ^ (state >>> 13), 3266489917);
    return ((state ^= state >>> 16) >>> 0) / 4294967296;
  };
}

function randomInt(random: () => number, min: number, max: number) {
  return Math.floor(random() * (max - min + 1)) + min;
}

function pickSeedItem<T>(random: () => number, items: T[]) {
  return items[Math.floor(random() * items.length)] ?? items[0];
}

function clampStarterCoord(coord: Coord, margin = 4, bounds: WorldBounds = worldBoundsForSize("small")): Coord {
  return {
    x: Math.max(margin, Math.min(bounds.width - margin - 1, Math.round(coord.x))),
    y: Math.max(margin, Math.min(bounds.height - margin - 1, Math.round(coord.y))),
  };
}

function clearSettlementGround(tiles: Tile[][], center: Coord, radius: number) {
  const centerHeight = Math.max(tiles[center.y]?.[center.x]?.height ?? WATER_LEVEL + 3, WATER_LEVEL + 3);
  return tiles.map((row) =>
    row.map((tile) => {
      const distance = Math.hypot(tile.x - center.x, tile.y - center.y);
      if (distance > radius) {
        return tile;
      }

      const blend = Math.max(0, 1 - distance / (radius + 1));
      const height = Math.max(WATER_LEVEL + 1, Math.round((tile.height * (1 - blend * 0.45) + centerHeight * blend * 0.45) * 2) / 2);
      return { ...tile, height, type: tileTypeFromHeight(height) };
    }),
  );
}

function coordAtFraction(path: Coord[], fraction: number) {
  if (path.length === 0) {
    return null;
  }

  return path[Math.max(0, Math.min(path.length - 1, Math.round((path.length - 1) * fraction)))] ?? null;
}

function isClearTile(tiles: Tile[][], coord: Coord) {
  const tile = tiles[coord.y]?.[coord.x];
  return Boolean(tile && tile.type === "grass" && !tile.road && !tile.stopId && !tile.depotId);
}

function findClearNear(tiles: Tile[][], desired: Coord, maxRadius = 5) {
  const bounds = worldBoundsFromTiles(tiles);
  const start = clampStarterCoord(desired, 2, bounds);
  if (isClearTile(tiles, start)) {
    return start;
  }

  for (let radius = 1; radius <= maxRadius; radius += 1) {
    for (let y = start.y - radius; y <= start.y + radius; y += 1) {
      for (let x = start.x - radius; x <= start.x + radius; x += 1) {
        const coord = clampStarterCoord({ x, y }, 2, bounds);
        if (isClearTile(tiles, coord)) {
          return coord;
        }
      }
    }
  }

  return start;
}

function findStopNearPath(tiles: Tile[][], path: Coord[], fraction: number, side: 1 | -1) {
  const bounds = worldBoundsFromTiles(tiles);
  const sampleIndex = Math.max(1, Math.min(path.length - 2, Math.round((path.length - 1) * fraction)));
  const sample = path[sampleIndex] ?? coordAtFraction(path, fraction);
  const previous = path[sampleIndex - 1] ?? sample;
  const next = path[sampleIndex + 1] ?? sample;
  if (!sample || !previous || !next) {
    return null;
  }

  const dx = next.x - previous.x;
  const dy = next.y - previous.y;
  const length = Math.hypot(dx, dy) || 1;
  const normal = { x: (-dy / length) * side, y: (dx / length) * side };

  for (const distance of [0, 1, 2]) {
    const coord = clampStarterCoord({ x: sample.x + normal.x * distance, y: sample.y + normal.y * distance }, 2, bounds);
    if (canPlaceStop(tiles, coord)) {
      return coord;
    }
  }

  for (let radius = 1; radius <= 5; radius += 1) {
    for (let y = sample.y - radius; y <= sample.y + radius; y += 1) {
      for (let x = sample.x - radius; x <= sample.x + radius; x += 1) {
        const coord = clampStarterCoord({ x, y }, 2, bounds);
        if (canPlaceStop(tiles, coord)) {
          return coord;
        }
      }
    }
  }

  return null;
}

function findDepotNearPath(tiles: Tile[][], path: Coord[], fraction: number, side: 1 | -1) {
  const bounds = worldBoundsFromTiles(tiles);
  const sample = coordAtFraction(path, fraction);
  if (!sample) {
    return null;
  }

  for (let radius = 1; radius <= 6; radius += 1) {
    for (let y = sample.y - radius; y <= sample.y + radius; y += 1) {
      for (let x = sample.x - radius; x <= sample.x + radius; x += 1) {
        const coord = clampStarterCoord({ x: x + side, y }, 2, bounds);
        if (canPlaceDepot(tiles, coord)) {
          return coord;
        }
      }
    }
  }

  return null;
}

function createSeededRoadAlignment(
  id: string,
  name: string,
  controlPoints: Coord[],
  nodeIds: string[],
  tiles: Tile[][],
  radius: number,
): RoadAlignment {
  const plan = buildRoadPlan(tiles, controlPoints);
  return {
    id,
    name,
    mode: "road",
    nodeIds,
    controlPoints,
    curveRadii: controlPoints.map(() => radius),
    path: plan?.path ?? controlPoints,
    roadType: "dirt",
  };
}

const villagePrefixes = ["Ash", "Bell", "Brook", "Elm", "Fox", "Green", "Hazel", "Mill", "Oak", "Stone"];
const villageSuffixes = ["ford", "hollow", "wick", "mere", "bridge", "field", "bury", "cross"];

function createStarterRoute(
  id: string,
  name: string,
  stopIds: string[],
  tiles: Tile[][],
  alignments: RoadAlignment[],
  stops: BusStop[],
): Route {
  const path = computeRoutePath(tiles, alignments, stops, stopIds);

  return {
    id,
    name,
    stopIds,
    path: path ?? [],
  };
}

function createStarterBus(id: string, route: Route | undefined, depot: BusDepot, inService: boolean): Bus {
  const start = route?.path[0] ?? { x: depot.x + 0.5, y: depot.y + 0.7 };
  return {
    id,
    routeId: route?.id ?? null,
    x: start.x,
    y: start.y,
    passengers: 0,
    fareMultiplier: 1,
    tripFarePerPassenger: undefined,
    energy: 100,
    maxEnergy: 100,
    speed: inService && route?.path.length ? BUS_SPEED_TILES_PER_SECOND * 0.55 : 0,
    fuel: "steam",
    status: inService && route?.path.length ? "in-service" : "in-depot",
    depotId: depot.id,
    direction: 1,
    pathIndex: 0,
    progress: 0,
  };
}

function createStarterScenario(seedText = DEFAULT_WORLD_SEED, worldSize: WorldSize = "small"): StarterGameState {
  const worldBounds = worldBoundsForSize(worldSize);
  const sizeScale = worldBounds.width / WORLD_SIZE_PRESETS.small.width;
  const extraPlaceCount = worldSize === "small" ? 0 : worldSize === "medium" ? 3 : 6;
  const random = createSeedRandom(seedText);
  let tiles = forceStarterGround(createInitialTiles(seedText, worldBounds));
  const clampWorld = (coord: Coord, margin = 4) => clampStarterCoord(coord, margin, worldBounds);
  const villageCenter = clampWorld({
    x: worldBounds.width / 2 + randomInt(random, -5, 5),
    y: worldBounds.height / 2 + randomInt(random, -5, 5),
  });
  const villageName = `${pickSeedItem(random, villagePrefixes)}${pickSeedItem(random, villageSuffixes)}`;
  tiles = clearSettlementGround(tiles, villageCenter, 8);

  const roadReach = Math.round(20 * Math.min(sizeScale, 1.65));
  const crossReach = Math.round(16 * Math.min(sizeScale, 1.55));
  const west = clampWorld({ x: villageCenter.x - randomInt(random, roadReach - 3, roadReach + 4), y: villageCenter.y + randomInt(random, -4, 4) });
  const east = clampWorld({ x: villageCenter.x + randomInt(random, roadReach - 3, roadReach + 4), y: villageCenter.y + randomInt(random, -4, 4) });
  const north = clampWorld({ x: villageCenter.x + randomInt(random, -4, 4), y: villageCenter.y - randomInt(random, crossReach - 2, crossReach + 3) });
  const south = clampWorld({ x: villageCenter.x + randomInt(random, -4, 4), y: villageCenter.y + randomInt(random, crossReach - 2, crossReach + 3) });
  const mainJunction = clampWorld({ x: villageCenter.x + randomInt(random, -1, 1), y: villageCenter.y + randomInt(random, -1, 1) });
  const spurJunction = clampWorld({ x: mainJunction.x + randomInt(random, 5, 8), y: mainJunction.y + randomInt(random, -1, 2) });
  const laneEnd = clampWorld({ x: villageCenter.x + randomInt(random, 7, 11), y: villageCenter.y + randomInt(random, 5, 9) });

  const crossingNodeId = "node-crossing";
  const spurNodeId = "node-spur";
	const mainControls = [
	    west,
	    clampWorld({ x: mainJunction.x - 8, y: mainJunction.y + randomInt(random, -3, 2) }),
	    mainJunction,
	    spurJunction,
	    east,
	  ];
	  const northSouthControls = [
	    north,
	    clampWorld({ x: mainJunction.x + randomInt(random, -3, 2), y: mainJunction.y - 7 }),
	    mainJunction,
	    clampWorld({ x: mainJunction.x + randomInt(random, -2, 3), y: mainJunction.y + 7 }),
	    south,
	  ];
	  const laneControls = [
	    spurJunction,
	    clampWorld({ x: spurJunction.x + 3, y: spurJunction.y + randomInt(random, 3, 5) }),
	    laneEnd,
	  ];

  const roadAlignments = [
    createSeededRoadAlignment("road-1", `${villageName} Road`, mainControls, ["node-1", "node-2", crossingNodeId, spurNodeId, "node-4"], tiles, 1.25),
    createSeededRoadAlignment("road-2", "Mill Lane", northSouthControls, ["node-5", "node-6", crossingNodeId, "node-7", "node-8"], tiles, 1.05),
    createSeededRoadAlignment("road-3", "Depot Spur", laneControls, [spurNodeId, "node-9", "node-10"], tiles, 0.85),
  ];

  for (const alignment of roadAlignments) {
    tiles = cloneTilesWithRoads(
      applyRoadEarthwork(tiles, createRoadEarthworkPlan(tiles, alignment.path, alignment.controlPoints)),
      alignment.path,
    );
  }

  const stopSeeds = [
    { alignment: roadAlignments[0], fraction: 0.18, side: 1 as const, name: "West Gate", passengers: randomInt(random, 7, 13) },
    { alignment: roadAlignments[0], fraction: 0.82, side: -1 as const, name: "East Gate", passengers: randomInt(random, 7, 13) },
    { alignment: roadAlignments[1], fraction: 0.18, side: -1 as const, name: "North Green", passengers: randomInt(random, 5, 10) },
    { alignment: roadAlignments[1], fraction: 0.82, side: 1 as const, name: "South Field", passengers: randomInt(random, 5, 10) },
  ];
  const stops: BusStop[] = [];
  stopSeeds.forEach((stopSeed, index) => {
    const coord = findStopNearPath(tiles, stopSeed.alignment.path, stopSeed.fraction, stopSeed.side);
    if (!coord) {
      return;
    }

    const stop: BusStop = attachStopToRoad({
      id: `stop-${index + 1}`,
      name: stopSeed.name,
      x: coord.x,
      y: coord.y,
      side: index % 2 === 0 ? -1 : 1,
      passengers: stopSeed.passengers,
      farePercent: DEFAULT_STOP_FARE_PERCENT,
      appeal: randomInt(random, 90, 115),
      waitHistory: [stopSeed.passengers],
    }, roadAlignments, stopSeed.alignment.id);

    stops.push(stop);
    tiles = cloneTilesWithChange(tiles, stop, { stopId: stop.id });
  });

  const depotCoord =
    findDepotNearPath(tiles, roadAlignments[2].path, 0.9, random() > 0.5 ? 1 : -1) ??
    findDepotNearPath(tiles, roadAlignments[0].path, 0.55, 1) ??
    findClearNear(tiles, { x: villageCenter.x + 4, y: villageCenter.y + 4 });
  const depot: BusDepot = { id: "depot-1", name: `${villageName} Garage`, x: depotCoord.x, y: depotCoord.y, capacity: 4 };
  tiles = applyBuildingEarthwork(tiles, depotFootprint(depot), 2);
  tiles = cloneTilesWithDepot(tiles, depot);

  const cityTargets = [
	    { x: mainJunction.x - 5, y: mainJunction.y - 3 },
	    { x: mainJunction.x + 4, y: mainJunction.y + 4 },
	  ];
  for (let index = 0; index < extraPlaceCount; index += 1) {
    const angle = (Math.PI * 2 * index) / Math.max(1, extraPlaceCount) + random() * 0.5;
    const distance = randomInt(random, Math.round(18 * sizeScale), Math.round(30 * sizeScale));
    cityTargets.push({
      x: villageCenter.x + Math.cos(angle) * distance,
      y: villageCenter.y + Math.sin(angle) * distance,
    });
  }
	  const cities: City[] = cityTargets.map((target, index) => {
	    const coord = findClearNear(tiles, target, 4);
	    return {
	      id: `city-${index + 1}`,
	      name:
	        index === 0
	          ? villageName
	          : `${pickSeedItem(random, villagePrefixes)}${pickSeedItem(random, villageSuffixes)} ${index === 1 ? "Market" : "Village"}`,
	      x: coord.x,
	      y: coord.y,
	      population: randomInt(random, index < 2 ? 24 : 16, index < 2 ? 78 : 58),
	      discovered: true,
	    };
	  });
  for (const city of cities) {
    tiles = applyBuildingEarthwork(tiles, [city], 2);
  }

	  const industries: Industry[] = [
	    {
	      id: "industry-1",
      name: `${pickSeedItem(random, ["Pine", "Cedar", "Oak", "Birch"])} Camp`,
      type: "forest-camp",
      ...findClearNear(tiles, { x: villageCenter.x - randomInt(random, 15, 21), y: villageCenter.y - randomInt(random, 10, 18) }),
      produces: "timber",
      discovered: true,
    },
    {
      id: "industry-2",
      name: `${pickSeedItem(random, ["Reed", "Brook", "Marsh", "Willow"])} Fishery`,
      type: "fishery",
      ...findClearNear(tiles, { x: villageCenter.x + randomInt(random, 12, 20), y: villageCenter.y - randomInt(random, 11, 18) }),
      produces: "fish",
      discovered: true,
    },
    {
      id: "industry-3",
      name: `${pickSeedItem(random, ["Clay", "Stone", "Copper", "Wheel"])} Workshop`,
      type: "workshop",
      ...findClearNear(tiles, { x: villageCenter.x + randomInt(random, 10, 18), y: villageCenter.y + randomInt(random, 10, 17) }),
      produces: "tools",
      demand: "timber",
      discovered: true,
	    },
	  ];
  const industryKinds: Array<{ type: Industry["type"]; produces: string; demand?: string; names: string[]; suffix: string }> = [
    { type: "forest-camp", produces: "timber", names: ["Pine", "Cedar", "Oak", "Birch"], suffix: "Camp" },
    { type: "fishery", produces: "fish", names: ["Reed", "Brook", "Marsh", "Willow"], suffix: "Fishery" },
    { type: "workshop", produces: "tools", demand: "timber", names: ["Clay", "Stone", "Copper", "Wheel"], suffix: "Workshop" },
  ];
  const targetIndustryCount = worldSize === "small" ? 3 : worldSize === "medium" ? 7 : 11;
  for (let index = industries.length; index < targetIndustryCount; index += 1) {
    const kind = industryKinds[index % industryKinds.length];
    const angle = random() * Math.PI * 2;
    const distance = randomInt(random, Math.round(16 * sizeScale), Math.round(38 * sizeScale));
    const coord = findClearNear(
      tiles,
      { x: villageCenter.x + Math.cos(angle) * distance, y: villageCenter.y + Math.sin(angle) * distance },
      7,
    );
    industries.push({
      id: `industry-${index + 1}`,
      name: `${pickSeedItem(random, kind.names)} ${kind.suffix}`,
      type: kind.type,
      x: coord.x,
      y: coord.y,
      produces: kind.produces,
      demand: kind.demand,
      discovered: true,
    });
  }
  for (const industry of industries) {
    tiles = applyBuildingEarthwork(tiles, [industry], 1);
  }

  const routes = [
    createStarterRoute("route-1", `${villageName} Crosstown`, ["stop-1", "stop-2"], tiles, roadAlignments, stops),
    createStarterRoute("route-2", "Market Shuttle", ["stop-3", "stop-4"], tiles, roadAlignments, stops),
  ];
  const buses = [
    createStarterBus("bus-1", routes[0], depot, true),
    createStarterBus("bus-2", routes[1], depot, true),
    createStarterBus("bus-3", routes[0], depot, false),
  ];

  return {
    money: STARTING_MONEY,
    tiles,
    terrainPreviewTiles: null,
    terrainUndoStack: [],
    selectedTool: "select",
    hoveredTile: null,
    selectedTile: null,
    selectedRoadAlignmentId: null,
    selectedRouteId: null,
    selectedBusId: null,
	    openBusPanelIds: [],
	    showGrid: true,
	    showShadows: true,
	    busCameraFollowId: null,
	    busLocateRequest: null,
	    busCameraViewport: null,
	    busCameraViewports: {},
	    terraformBrushSize: 2,
    terraformIntensity: TERRAFORM_STEP * 1.5,
    roadDraftPoints: [],
    transportNodes: roadAlignments.flatMap((alignment) =>
      alignment.controlPoints.map((point, index) => ({ ...point, id: alignment.nodeIds[index] })),
    ).filter((node, index, nodes) => nodes.findIndex((candidate) => candidate.id === node.id) === index),
    roadAlignments,
    routeDraftStopIds: [],
    stops,
    depots: [depot],
    cities,
    industries,
    routes,
	    buses,
	    worldSeed: seedText,
	    worldSize,
	    worldBounds,
	    logs: [
	      {
	        id: 0,
	        text: `Expedition "${seedText}" founded a ${worldSize} world around ${villageName}.`,
      },
    ],
    debugEvents: [
      {
        id: 0,
        time: Date.now(),
	        tag: "system",
	        message: "Scenario loaded",
	        data: { seed: seedText, worldSize, bounds: worldBounds, stops: stops.length, roads: roadAlignments.length },
      },
    ],
    passengerSpawnTimer: 0,
    nextLogId: 1,
    nextDebugEventId: 1,
  };
}

export const useGameStore = create<GameStore>()(
  persist(
    (set, get) => ({
      ...createStarterScenario(DEFAULT_WORLD_SEED, "small"),

  setTool: (tool) =>
    set((state) => {
      const nextState = { ...state, selectedTool: tool };
      return {
        selectedTool: tool,
        terrainPreviewTiles: isTerrainTool(tool) ? createTerrainPreview(nextState, state.selectedTile) : null,
        terrainUndoStack: [],
        roadDraftPoints: tool === "build-road" ? state.roadDraftPoints : [],
        selectedRoadAlignmentId: tool === "select" ? state.selectedRoadAlignmentId : null,
        selectedBusId: tool === "select" ? state.selectedBusId : null,
        routeDraftStopIds: tool === "create-route" ? state.routeDraftStopIds : [],
        selectedRouteId: tool === "create-route" || tool === "select" ? state.selectedRouteId : null,
        ...pushDebug(state, "tool", "Tool changed", { from: state.selectedTool, to: tool }),
      };
    }),

  setHoveredTile: (coord) => set({ hoveredTile: coord }),
	  selectTile: (coord) => set({ selectedTile: coord, selectedRoadAlignmentId: null, selectedRouteId: null, selectedBusId: null }),
	  selectRoute: (routeId) => set({ selectedRouteId: routeId, selectedRoadAlignmentId: null, selectedBusId: null, selectedTool: "select" }),
	  selectBus: (busId) =>
	    set((state) => ({
	      selectedBusId: busId,
	      openBusPanelIds: busId && !state.openBusPanelIds.includes(busId) ? [...state.openBusPanelIds, busId] : state.openBusPanelIds,
	      selectedRoadAlignmentId: null,
	      selectedRouteId: null,
	      selectedTile: null,
	      selectedTool: "select",
	    })),
	  closeBusPanel: (busId) =>
	    set((state) => ({
	      openBusPanelIds: state.openBusPanelIds.filter((candidate) => candidate !== busId),
	      selectedBusId: state.selectedBusId === busId ? null : state.selectedBusId,
	      busCameraFollowId: state.busCameraFollowId === busId ? null : state.busCameraFollowId,
	      busCameraViewports: Object.fromEntries(
	        Object.entries(state.busCameraViewports).filter(([candidateBusId]) => candidateBusId !== busId),
	      ),
	    })),
	  setShowGrid: (showGrid) => set({ showGrid }),
	  setShowShadows: (showShadows) => set({ showShadows }),
	  setBusCameraFollow: (busId) => set({ busCameraFollowId: busId }),
	  locateBus: (busId) =>
	    set((state) => ({
	      selectedBusId: busId,
	      openBusPanelIds: state.openBusPanelIds.includes(busId) ? state.openBusPanelIds : [...state.openBusPanelIds, busId],
	      busLocateRequest: { busId, id: (state.busLocateRequest?.id ?? 0) + 1 },
	    })),
	  setBusCameraViewport: (viewport) => set({ busCameraViewport: viewport }),
	  setBusCameraViewportForBus: (busId, viewport) =>
	    set((state) => {
	      if (!viewport) {
	        const next = { ...state.busCameraViewports };
	        delete next[busId];
	        return { busCameraViewports: next };
	      }

	      return {
	        busCameraViewports: {
	          ...state.busCameraViewports,
	          [busId]: viewport,
	        },
	      };
	    }),
  clearDebugEvents: () => set((state) => ({ debugEvents: [], nextDebugEventId: state.nextDebugEventId })),
  addDebugEvent: (tag, message, data) => set((state) => pushDebug(state, tag, message, data)),

  handleTileClick: (coord) => {
    const state = get();
    const tile = state.tiles[coord.y]?.[coord.x];

    if (!tile) {
      return;
    }

    if (state.selectedTool === "build-road") {
      if (state.roadDraftPoints.length === 0) {
        if (!canUseRoadPlanPoint(state.tiles, coord)) {
          set({
            ...pushLog(state, "Road plans need grass or existing road tiles."),
            ...pushDebug(state, "road", "Road draft start rejected", {
              coord: debugCoord(coord),
              tile: tile
                ? { type: tile.type, road: tile.road, stopId: tile.stopId ?? null, depotId: tile.depotId ?? null }
                : null,
            }),
          });
          return;
        }

        set({
          roadDraftPoints: [coord],
          selectedTile: coord,
          ...pushLog(state, `Road start set at ${coord.x}, ${coord.y}. Add points, then finish.`),
          ...pushDebug(state, "road", "Road draft started", { coord: debugCoord(coord) }),
        });
        return;
      }

      const planPoints = [...state.roadDraftPoints, coord];
      const isClosingLoop = state.roadDraftPoints.length >= 3 && coordKey(coord) === coordKey(state.roadDraftPoints[0]);
      if (isClosingLoop) {
        set((latest) => commitRoadDraftChange(latest, planPoints));
        return;
      }

      const plan = buildRoadPlan(state.tiles, planPoints);
      if (!plan) {
        set({
          ...pushLog(state, "That point cannot connect cleanly."),
          ...pushDebug(state, "road", "Road draft point rejected", {
            coord: debugCoord(coord),
            controls: debugCoords(planPoints),
          }),
        });
        return;
      }

      set({
        roadDraftPoints: planPoints,
        selectedRoadAlignmentId: null,
        selectedTile: coord,
        ...pushLog(state, `Added road point ${planPoints.length}.`),
        ...pushDebug(state, "road", "Road draft point added", {
          coord: debugCoord(coord),
          controls: debugCoords(planPoints),
          previewPathLength: plan.path.length,
          previewNewRoads: plan.newRoads.length,
        }),
      });
      return;
    }

    if (state.selectedTool === "remove-road") {
      get().removeRoad(coord);
      return;
    }

    if (state.selectedTool === "build-stop") {
      get().buildBusStop(coord);
      return;
    }

    if (state.selectedTool === "build-depot") {
      get().buildBusDepot(coord);
      return;
    }

    if (state.selectedTool === "terrain") {
      if (!canTerraformTile(tile)) {
        set({ ...pushLog(state, "Clear land before editing terrain there.") });
        return;
      }

      set({
        selectedTile: coord,
        selectedRoadAlignmentId: null,
        selectedRouteId: null,
        selectedBusId: null,
        ...pushLog(
          state,
          state.terrainPreviewTiles
            ? `Terrain target moved to ${coord.x}, ${coord.y}.`
            : `Terrain target set at ${coord.x}, ${coord.y}. Use the pyramids to preview changes.`,
        ),
      });
      return;
    }

    if (state.selectedTool === "create-route" && tile.stopId) {
      get().selectStopForRoute(tile.stopId);
      return;
    }

    if (state.selectedTool === "create-route") {
      set({ ...pushLog(state, "Pick stops or stations as route waypoints.") });
      return;
    }

    get().selectTile(coord);
  },

  handleTileDoubleClick: (coord) => {
    const state = get();
    if (state.selectedTool !== "build-road") {
      get().handleTileClick(coord);
      return;
    }

    if (!canUseRoadPlanPoint(state.tiles, coord)) {
      set({
        ...pushLog(state, "Control points need grass or existing road tiles."),
        ...pushDebug(state, "road", "Road double-click rejected: invalid control target", { coord: debugCoord(coord) }),
      });
      return;
    }

    if (state.roadDraftPoints.length === 0) {
      set({
        roadDraftPoints: [coord],
        selectedTile: coord,
        ...pushLog(state, `Road start set at ${coord.x}, ${coord.y}.`),
        ...pushDebug(state, "road", "Road draft started by double-click", { coord: debugCoord(coord) }),
      });
      return;
    }

    const points = [...state.roadDraftPoints, coord];
    const plan = buildRoadPlan(state.tiles, points);
    if (!plan) {
      set({
        ...pushLog(state, "That control point cannot connect cleanly."),
        ...pushDebug(state, "road", "Road double-click commit rejected", {
          coord: debugCoord(coord),
          controls: debugCoords(points),
        }),
      });
      return;
    }

    set((latest) => commitRoadDraftChange(latest, points));
  },

  handleRoadClick: (alignmentId, coord) =>
    set((state) => {
      if (state.selectedTool === "build-road") {
        return {};
      }

      if (state.selectedTool === "create-route") {
        return { ...pushLog(state, "Routes use stops and stations as waypoints.") };
      }

      if (state.selectedTool === "build-stop") {
        return buildBusStopChange(state, coord, alignmentId);
      }

      return {
        selectedRoadAlignmentId: alignmentId,
        selectedRouteId: null,
        selectedBusId: null,
        selectedTool: "select",
        roadDraftPoints: [],
        selectedTile: coord,
        ...pushDebug(state, "road", "Road selected", { alignmentId, coord: debugCoord(coord) }),
      };
    }),

  handleRoadDoubleClick: (alignmentId, coord) =>
    set((state) => {
      const alignment = state.roadAlignments.find((candidate) => candidate.id === alignmentId);
      if (!alignment) {
        return {
          ...pushLog(state, "Could not select that road."),
          ...pushDebug(state, "road", "Road double-click failed: missing alignment", {
            alignmentId,
            coord: debugCoord(coord),
          }),
        };
      }

      if (state.selectedRoadAlignmentId !== alignmentId) {
        return {
          selectedRoadAlignmentId: alignmentId,
          selectedTool: "select",
          roadDraftPoints: [],
          selectedTile: coord,
          ...pushLog(state, "Road selected. Double-click it again to add a control point."),
          ...pushDebug(state, "road", "Road selected before control insertion", {
            alignmentId,
            coord: debugCoord(coord),
          }),
        };
      }

      if (!canUseRoadPlanPoint(state.tiles, coord)) {
        return {
          ...pushLog(state, "Road control points need grass or existing road tiles."),
          ...pushDebug(state, "road", "Road control insertion failed: invalid target", {
            alignmentId,
            coord: debugCoord(coord),
          }),
        };
      }

      const points = insertControlPoint(alignment.controlPoints, coord);
      if (points.map(coordKey).join("|") === alignment.controlPoints.map(coordKey).join("|")) {
        return {
          ...pushLog(state, "That road already has a control point there."),
          ...pushDebug(state, "road", "Road control insertion skipped: duplicate control", {
            alignmentId,
            coord: debugCoord(coord),
          }),
        };
      }
      const prepared = prepareRoadNetworkChange(state, points, alignmentId);
      if (!prepared) {
        return {
          ...pushLog(state, "That control point cannot connect cleanly."),
          ...pushDebug(state, "road", "Road control insertion failed: planner returned no path", {
            alignmentId,
            coord: debugCoord(coord),
            controls: debugCoords(points),
          }),
        };
      }

      const cost = prepared.plan.newRoads.length * COSTS.ROAD_PER_TILE;
      if (!canAfford(state, cost)) {
        return {
          ...pushLog(state, `Need $${cost.toLocaleString()} to add that control point.`),
          ...pushDebug(state, "road", "Road control insertion failed: insufficient funds", {
            alignmentId,
            coord: debugCoord(coord),
            cost,
            money: state.money,
          }),
        };
      }
      const tiles = replaceAlignmentRoadFootprintWithEarthwork(
        state.tiles,
        prepared.roadAlignments,
        alignmentId,
        prepared.plan.path,
        prepared.points,
      );
      const roadAlignments = prepared.roadAlignments.map((candidate) =>
        candidate.id === alignmentId
          ? {
              ...candidate,
              controlPoints: prepared.points,
              nodeIds: prepared.nodeIds,
              curveRadii: prepared.points.map((_, index) => candidate.curveRadii?.[index] ?? 0.78),
              path: prepared.plan.path,
            }
          : candidate,
      );
      const movedStops = moveStopsWithRoadPath(tiles, state.stops, alignmentId, alignment.path, prepared.plan.path);
      const routes = recomputeTransportRoutes(movedStops.tiles, roadAlignments, state.routes, movedStops.stops);

      return {
        money: state.money - cost,
        tiles: movedStops.tiles,
        stops: movedStops.stops,
        roadAlignments,
        transportNodes: upsertTransportNodes(state, prepared.points, prepared.nodeIds),
        routes,
        buses: refreshBusesForRouteNetworkChange({ ...state, stops: movedStops.stops }, movedStops.tiles, roadAlignments, routes),
        selectedTile: followMovedSelectedStop(coord, state.stops, movedStops.stops),
        ...pushLog(state, `Added control point to road for $${cost.toLocaleString()}.`),
        ...pushDebug(state, "road", "Road control inserted", {
          alignmentId,
          coord: debugCoord(coord),
          controls: debugCoords(prepared.points),
          pathLength: prepared.plan.path.length,
          newRoads: prepared.plan.newRoads.length,
          cost,
          movedStops: movedStops.movedCount,
        }),
      };
    }),

  moveRoadControlPoint: (alignmentId, controlIndex, coord) =>
    set((state) => {
      const alignment = state.roadAlignments.find((candidate) => candidate.id === alignmentId);
      if (!alignment || !alignment.controlPoints[controlIndex]) {
        return {};
      }

      if (!canUseRoadPlanPoint(state.tiles, coord)) {
        return {};
      }

      const points = alignment.controlPoints.map((point, index) => (index === controlIndex ? coord : point));
      const nodeIds = alignment.nodeIds ?? [];
      const plan = buildRoadPlan(state.tiles, points);
      if (!plan) {
        return {};
      }

      const tiles = replaceAlignmentRoadFootprintWithEarthwork(state.tiles, state.roadAlignments, alignmentId, plan.path, points);
      const roadAlignments = state.roadAlignments.map((candidate) =>
        candidate.id === alignmentId ? { ...candidate, controlPoints: points, path: plan.path } : candidate,
      );
      const movedStops = moveStopsWithRoadPath(tiles, state.stops, alignmentId, alignment.path, plan.path);
      const routes = recomputeTransportRoutes(movedStops.tiles, roadAlignments, state.routes, movedStops.stops);
      return {
        tiles: movedStops.tiles,
        stops: movedStops.stops,
        routes,
        buses: refreshBusesForRouteNetworkChange({ ...state, stops: movedStops.stops }, movedStops.tiles, roadAlignments, routes),
        roadAlignments,
        transportNodes: nodeIds[controlIndex] ? upsertTransportNodes(state, [coord], [nodeIds[controlIndex]]) : state.transportNodes,
        selectedTile: followMovedSelectedStop(coord, state.stops, movedStops.stops),
        ...pushDebug(state, "stop", "Stops followed moved road", {
          alignmentId,
          movedStops: movedStops.movedCount,
        }),
      };
    }),

  setRoadCurveRadius: (alignmentId, controlIndex, radius) =>
    set((state) => {
      const clampedRadius = Math.max(0.08, Math.min(2.6, radius));
      const roadAlignments = state.roadAlignments.map((alignment) => {
        if (alignment.id !== alignmentId || controlIndex <= 0 || controlIndex >= alignment.controlPoints.length - 1) {
          return alignment;
        }

        const curveRadii = alignment.controlPoints.map((_, index) => alignment.curveRadii?.[index] ?? 0.78);
        curveRadii[controlIndex] = clampedRadius;
        return { ...alignment, curveRadii };
      });

      return {
        roadAlignments,
        routes: recomputeTransportRoutes(state.tiles, roadAlignments, state.routes, state.stops),
      };
    }),

  moveRoadNode: (nodeId, coord) =>
    set((state) => {
      if (!canUseRoadPlanPoint(state.tiles, coord)) {
        return {};
      }

      let tiles = state.tiles;
      let stops = state.stops;
      let nextAlignments = state.roadAlignments;
      let changed = false;
      let movedStopCount = 0;

      for (const alignment of nextAlignments) {
        const nodeIndexes = (alignment.nodeIds ?? []).flatMap((candidateNodeId, index) =>
          candidateNodeId === nodeId ? [index] : [],
        );

        if (nodeIndexes.length === 0) {
          continue;
        }

        const points = alignment.controlPoints.map((point, index) => (nodeIndexes.includes(index) ? coord : point));
        const plan = buildRoadPlan(tiles, points);
        if (!plan) {
          continue;
        }

        tiles = replaceAlignmentRoadFootprintWithEarthwork(tiles, nextAlignments, alignment.id, plan.path, points);
        const movedStops = moveStopsWithRoadPath(tiles, stops, alignment.id, alignment.path, plan.path);
        tiles = movedStops.tiles;
        stops = movedStops.stops;
        movedStopCount += movedStops.movedCount;
        nextAlignments = nextAlignments.map((candidate) =>
          candidate.id === alignment.id ? { ...candidate, controlPoints: points, path: plan.path } : candidate,
        );
        changed = true;
      }

      if (!changed) {
        return {};
      }
      const routes = recomputeTransportRoutes(tiles, nextAlignments, state.routes, stops);

      return {
        tiles,
        stops,
        roadAlignments: nextAlignments,
        transportNodes: upsertTransportNodes(state, [coord], [nodeId]),
        routes,
        buses: refreshBusesForRouteNetworkChange({ ...state, stops }, tiles, nextAlignments, routes),
        selectedTile: followMovedSelectedStop(coord, state.stops, stops),
        ...pushDebug(state, "stop", "Stops followed moved road node", { nodeId, movedStops: movedStopCount }),
      };
    }),

  commitRoadDraft: (coord) =>
    set((state) => {
      const points = coord ? [...state.roadDraftPoints, coord] : state.roadDraftPoints;
      return commitRoadDraftChange(state, points);
    }),

  undoRoadDraftPoint: () =>
    set((state) => {
      if (state.roadDraftPoints.length === 0) {
        return {};
      }

      const roadDraftPoints = state.roadDraftPoints.slice(0, -1);
      return {
        roadDraftPoints,
        selectedTile: roadDraftPoints.at(-1) ?? null,
        ...pushLog(state, roadDraftPoints.length > 0 ? "Removed last road point." : "Road draft cleared."),
      };
    }),

  cancelRoadDraft: () =>
    set((state) => ({
      roadDraftPoints: [],
      selectedRoadAlignmentId: null,
      ...pushLog(state, "Road draft cancelled."),
    })),

  buildRoad: (coord) =>
    set((state) => {
      const tile = state.tiles[coord.y]?.[coord.x];
      if (!tile || tile.type !== "grass" || tile.road || tile.stopId || tile.depotId) {
        return { ...pushLog(state, "Roads need empty grass tiles.") };
      }

      if (!canAfford(state, COSTS.ROAD_PER_TILE)) {
        return { ...pushLog(state, "Not enough money for road construction.") };
      }

      const alignmentId = `road-${state.roadAlignments.length + 1}`;
      const nodeIds = createRoadNodeIds(state, [coord]);
      return {
        money: state.money - COSTS.ROAD_PER_TILE,
        tiles: cloneTilesWithChange(state.tiles, coord, { road: true }),
        roadAlignments: [
          ...state.roadAlignments,
          {
            id: alignmentId,
            name: `Road ${state.roadAlignments.length + 1}`,
            mode: "road",
            controlPoints: [coord],
            nodeIds,
            path: [coord],
            roadType: "dirt",
          } satisfies RoadAlignment,
        ],
        transportNodes: upsertTransportNodes(state, [coord], nodeIds),
        roadDraftPoints: [],
        selectedRoadAlignmentId: alignmentId,
        ...pushLog(state, `Built road at ${coord.x}, ${coord.y}.`),
      };
    }),

  removeRoad: (coord) =>
    set((state) => {
      const tile = state.tiles[coord.y]?.[coord.x];
      if (tile?.depotId) {
        return removeDepotChange(state, tile.depotId);
      }

      if (tile?.stopId) {
        return removeStopChange(state, tile.stopId);
      }

      if (!tile?.road) {
        return { ...pushLog(state, "There is no road on that tile.") };
      }

      const clickedKey = coordKey(coord);
      const removedAlignmentIds = new Set(
        state.roadAlignments
          .filter((alignment) => alignment.path.some((point) => coordKey(point) === clickedKey))
          .map((alignment) => alignment.id),
      );
      const roadAlignments =
        removedAlignmentIds.size > 0
          ? state.roadAlignments.filter((alignment) => !removedAlignmentIds.has(alignment.id))
          : state.roadAlignments;
      const tiles =
        removedAlignmentIds.size > 0
          ? cloneTilesForRoadAlignments(state.tiles, roadAlignments)
          : cloneTilesWithChange(state.tiles, coord, { road: false });
      const routes = recomputeTransportRoutes(tiles, roadAlignments, state.routes, state.stops);

      return {
        tiles,
        roadAlignments,
        transportNodes: pruneTransportNodes(state, roadAlignments),
        selectedRoadAlignmentId:
          state.selectedRoadAlignmentId && removedAlignmentIds.has(state.selectedRoadAlignmentId)
            ? null
            : state.selectedRoadAlignmentId,
        roadDraftPoints: [],
        routes,
        buses: refreshBusesForRouteNetworkChange(state, tiles, roadAlignments, routes),
        ...pushLog(state, `Removed road at ${coord.x}, ${coord.y}.`),
      };
    }),

  removeStop: (stopId) => set((state) => removeStopChange(state, stopId)),

  removeDepot: (depotId) => set((state) => removeDepotChange(state, depotId)),

  removeBus: (busId) => set((state) => removeBusChange(state, busId)),

  setStopFarePercent: (stopId, farePercent) =>
    set((state) => {
      if (!state.stops.some((stop) => stop.id === stopId)) {
        return { ...pushLog(state, "Could not find that stop.") };
      }

      return {
        stops: state.stops.map((stop) =>
          stop.id === stopId ? { ...stop, farePercent: clampStopFarePercent(farePercent) } : stop,
        ),
      };
    }),

  setStopAppeal: (stopId, appeal) =>
    set((state) => {
      if (!state.stops.some((stop) => stop.id === stopId)) {
        return { ...pushLog(state, "Could not find that stop.") };
      }

      return {
        stops: state.stops.map((stop) =>
          stop.id === stopId ? { ...stop, appeal: clampStopAppeal(appeal) } : stop,
        ),
      };
    }),

  flipStopSide: (stopId) =>
    set((state) => {
      if (!state.stops.some((stop) => stop.id === stopId)) {
        return { ...pushLog(state, "Could not find that stop.") };
      }

      return {
        stops: state.stops.map((stop) =>
          stop.id === stopId ? { ...stop, side: stop.side === 1 ? -1 : 1 } : stop,
        ),
        ...pushLog(state, "Bus stop moved to the opposite road side."),
      };
    }),

  buildBusStop: (coord) =>
    set((state) => buildBusStopChange(state, coord)),

  buildBusDepot: (coord) =>
    set((state) => {
      if (!canPlaceDepot(state.tiles, coord)) {
        return { ...pushLog(state, "Bus depots need a clear 2x2 grass area touching a road.") };
      }

      if (!canAfford(state, COSTS.BUS_DEPOT)) {
        return { ...pushLog(state, "Not enough money for a bus depot.") };
      }

      const id = `depot-${state.depots.length + 1}`;
      const depot: BusDepot = {
        id,
        name: `Bus Depot ${state.depots.length + 1}`,
        x: coord.x,
        y: coord.y,
        capacity: 2,
      };

	      return {
	        money: state.money - COSTS.BUS_DEPOT,
	        depots: [...state.depots, depot],
	        tiles: cloneTilesWithDepot(applyBuildingEarthwork(state.tiles, depotFootprint(depot), 2), depot),
	        selectedTile: coord,
	        ...pushLog(state, `${depot.name} opened with ${depot.capacity} bus bays.`),
	      };
    }),

  assignBusRoute: (busId, routeId) =>
    set((state) => {
      if (routeId && !state.routes.some((route) => route.id === routeId)) {
        return { ...pushLog(state, "Could not find that route.") };
      }

      return {
        buses: state.buses.map((bus) =>
          bus.id === busId
            ? {
                ...bus,
                routeId,
                legPath: undefined,
                turnaroundPath: undefined,
                turnaroundReturning: undefined,
                pendingDirection: undefined,
                serviceSide: undefined,
                targetStopId: undefined,
                pathIndex: 0,
                progress: 0,
              }
            : bus,
        ),
        ...pushLog(state, routeId ? `Assigned ${busId} to ${state.routes.find((route) => route.id === routeId)?.name}.` : `${busId} has no route.`),
      };
    }),

	  startBusService: (busId) =>
	    set((state) => {
	      const bus = state.buses.find((candidate) => candidate.id === busId);
      const route = bus?.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : null;
      if (!bus || !route || route.path.length < 2) {
        return { ...pushLog(state, "Assign a valid route before starting service.") };
      }

      const start = routeEndpointForDirection(route, 1);
      if (!start) {
        return { ...pushLog(state, "That route has no start point.") };
      }
      const depot = bus.depotId ? state.depots.find((candidate) => candidate.id === bus.depotId) : null;
      const depotPath = depot && bus.status === "in-depot"
        ? createDepotExitPath(state.tiles, state.roadAlignments, depot, start)
        : null;
      if (bus.status === "in-depot" && !depotPath) {
        return { ...pushLog(state, "No connected road path from depot to that route.") };
      }
      const roadStart = state.tiles[Math.round(bus.y)]?.[Math.round(bus.x)]?.road
        ? { x: Math.round(bus.x), y: Math.round(bus.y) }
        : start;
      const targetStop = targetStopForRouteDirection(state.stops, route, 1);
	      const legPath = planBusLegPath(state, route, 1, bus.status === "in-depot" ? start : roadStart, null, targetStop) ?? route.path;
		      return {
		        buses: state.buses.map((candidate) =>
		          candidate.id === busId
		            ? {
		                ...candidate,
		                status: depotPath ? "leaving-depot" as const : "in-service" as const,
		                depotPath: depotPath ?? undefined,
		                legPath,
		                direction: 1 as const,
		                pathIndex: 0,
	                progress: 0,
	                speed: 0,
	                paused: false,
	                autoRefuel: false,
	                turnFromDirection: undefined,
	                turningRemainingSeconds: undefined,
	                turningDurationSeconds: undefined,
	                turnaroundPath: undefined,
	                turnaroundReturning: undefined,
	                pendingDirection: targetStop?.side ?? undefined,
	                serviceSide: undefined,
	                targetStopId: targetStop?.id,
	                dwellRemainingSeconds: undefined,
                dwellDurationSeconds: undefined,
              }
            : candidate,
        ),
        ...pushLog(state, `${bus.id} started ${route.name}.`),
	      };
	    }),

	  toggleBusPaused: (busId) =>
	    set((state) => ({
	      buses: state.buses.map((bus) => (bus.id === busId ? { ...bus, paused: !bus.paused } : bus)),
	    })),

	  sendBusToDepot: (busId) =>
	    set((state) => {
      const bus = state.buses.find((candidate) => candidate.id === busId);
      if (!bus) {
        return { ...pushLog(state, "Could not find that bus.") };
      }

      const plan = createDepotReturnPlan(state, bus);
      if (!plan) {
        return { ...pushLog(state, "No connected road path to a depot.") };
      }

      return {
        buses: state.buses.map((candidate) =>
          candidate.id === busId
            ? {
                ...candidate,
                status: "to-depot" as const,
	                depotId: plan.depot.id,
	                depotPath: plan.path,
	                legPath: undefined,
	                autoRefuel: false,
                turnFromDirection: undefined,
                turningRemainingSeconds: undefined,
                turningDurationSeconds: undefined,
                turnaroundPath: undefined,
                turnaroundReturning: undefined,
                pendingDirection: undefined,
                serviceSide: undefined,
                targetStopId: undefined,
	                direction: 1 as const,
	                pathIndex: 0,
	                progress: 0,
	                speed: 0,
	                paused: false,
	                dwellRemainingSeconds: undefined,
                dwellDurationSeconds: undefined,
              }
            : candidate,
        ),
        ...pushLog(state, `${bus.id} is returning to ${plan.depot.name}.`),
      };
    }),

  refuelBus: (busId) =>
    set((state) => {
      const bus = state.buses.find((candidate) => candidate.id === busId);
      if (!bus) {
        return { ...pushLog(state, "Could not find that bus.") };
      }

      if (bus.status !== "in-depot") {
        return { ...pushLog(state, "Buses refuel at depots. Send it home for service.") };
      }

      return {
        buses: state.buses.map((candidate) =>
          candidate.id === busId ? { ...candidate, energy: candidate.maxEnergy, autoRefuel: false } : candidate,
        ),
        ...pushLog(state, `${busId} refueled in depot.`),
      };
    }),

  startRouteBuses: (routeId) =>
    set((state) => {
      const route = state.routes.find((candidate) => candidate.id === routeId);
      if (!route || route.path.length < 2) {
        return { ...pushLog(state, "That route has no connected path.") };
      }

	      return {
	        buses: state.buses.map((bus) =>
	          {
	            if (bus.routeId !== routeId) {
	              return bus;
	            }

	            const depot = bus.depotId ? state.depots.find((candidate) => candidate.id === bus.depotId) : null;
	            const start = routeEndpointForDirection(route, 1);
	            const depotPath = depot && bus.status === "in-depot" && start
	              ? createDepotExitPath(state.tiles, state.roadAlignments, depot, start)
	              : null;
	            const targetStop = targetStopForRouteDirection(state.stops, route, 1);
		            const legPath = start ? planBusLegPath(state, route, 1, start, null, targetStop) ?? route.path : route.path;
	            return {
	              ...bus,
	              status: depotPath ? "leaving-depot" as const : "in-service" as const,
	              depotPath: depotPath ?? undefined,
	              legPath,
	              direction: 1 as const,
	              pendingDirection: targetStop?.side ?? undefined,
	              serviceSide: undefined,
	              targetStopId: targetStop?.id,
	              pathIndex: 0,
	              progress: 0,
	              paused: false,
	              dwellRemainingSeconds: undefined,
	              dwellDurationSeconds: undefined,
	            };
	          }
	        ),
        ...pushLog(state, `Started buses on ${route.name}.`),
      };
    }),

  sendRouteBusesToDepot: (routeId) =>
    set((state) => {
      let changed = 0;
      const buses = state.buses.map((bus) => {
        if (bus.routeId !== routeId || bus.status !== "in-service") {
          return bus;
        }

	        const depotPlans = state.depots
	          .map((depot, index) => {
	            const accessRoad = getDepotAccessRoad(state.tiles, depot);
	            const path = accessRoad ? findTransportPath(state.roadAlignments, { x: bus.x, y: bus.y }, accessRoad) : null;
	            return path ? { depot, path: extendPathToDepotParking(path, state.tiles, depot, index) } : null;
	          })
          .filter((plan): plan is { depot: BusDepot; path: Coord[] } => Boolean(plan))
          .sort((a, b) => a.path.length - b.path.length);

        const plan = depotPlans[0];
        if (!plan) {
          return bus;
        }

        changed += 1;
        return {
          ...bus,
	          status: "to-depot" as const,
	          depotId: plan.depot.id,
	          depotPath: plan.path,
	          legPath: undefined,
	          turnaroundPath: undefined,
	          turnaroundReturning: undefined,
	          pendingDirection: undefined,
	          serviceSide: undefined,
	          targetStopId: undefined,
		          direction: 1 as const,
	          pathIndex: 0,
	          progress: 0,
	          paused: false,
	          dwellRemainingSeconds: undefined,
          dwellDurationSeconds: undefined,
        };
      });

      return {
        buses,
        ...pushLog(state, changed > 0 ? `Sent ${changed} bus(es) to depot.` : "No active buses to send to depot."),
      };
    }),

  setTerraformBrushSize: (size) =>
    set({
      terraformBrushSize: clampTerraformBrushSize(size),
    }),

  setTerraformIntensity: (intensity) =>
    set({
      terraformIntensity: clampTerraformIntensity(intensity),
    }),

  applyTerrainTool: () => {
    const state = get();
    const coord = state.selectedTile ?? state.hoveredTile;
    if (!coord) {
      set({ ...pushLog(state, "Pick a terrain tile first.") });
      return;
    }

    const previewTiles = state.terrainPreviewTiles ?? createTerrainPreview(state, coord);
    if (!previewTiles) {
      set({ ...pushLog(state, "Clear land before editing terrain there.") });
      return;
    }

    set({
      tiles: previewTiles,
      terrainPreviewTiles: null,
      terrainUndoStack: [],
      selectedTile: coord,
      ...pushLog(state, "Applied terrain edits."),
    });
  },

  cancelTerrainTool: () =>
    set((state) => ({
      selectedTile: null,
      terrainPreviewTiles: null,
      terrainUndoStack: [],
      ...pushLog(state, "Terrain edit cancelled."),
    })),

  undoTerrainTool: () => {
    const state = get();
    const previousPreview = state.terrainUndoStack.at(-1);
    if (!previousPreview) {
      set({ ...pushLog(state, "No terrain edit to undo.") });
      return;
    }

    set({
      terrainPreviewTiles: previousPreview === state.tiles ? null : previousPreview,
      terrainUndoStack: state.terrainUndoStack.slice(0, -1),
      ...pushLog(state, "Undid last terrain preview step."),
    });
  },

  nudgeTerrain: (coord, direction) => {
    const state = get();
    const baseTiles = state.terrainPreviewTiles ?? state.tiles;
    const tile = baseTiles[coord.y]?.[coord.x];
    if (!canTerraformTile(tile)) {
      set({ ...pushLog(state, "Clear land before editing terrain there.") });
      return;
    }

    const terrainPreviewTiles = createTerraformTiles(baseTiles, coord, state.terraformBrushSize, direction * state.terraformIntensity);
    if (!terrainPreviewTiles) {
      set({ ...pushLog(state, "Clear land before editing terrain there.") });
      return;
    }

    set({
      selectedTile: coord,
      selectedRoadAlignmentId: null,
      selectedBusId: null,
      terrainPreviewTiles,
      terrainUndoStack: [...state.terrainUndoStack, baseTiles],
      ...pushLog(state, `${direction > 0 ? "Raised" : "Lowered"} terrain preview at ${coord.x}, ${coord.y}.`),
    });
  },

  terraformTile: (coord, delta) =>
    set((state) => {
      const tiles = createTerraformTiles(state.tiles, coord, state.terraformBrushSize, delta);
      if (!tiles) {
        return { ...pushLog(state, "Clear land before terraforming it.") };
      }

      const radius = state.terraformBrushSize;
      return {
        tiles,
        terrainPreviewTiles: null,
        terrainUndoStack: [],
        selectedTile: coord,
        ...pushLog(
          state,
          `${delta > 0 ? "Raised" : "Lowered"} terrain around ${coord.x}, ${coord.y} with size ${radius}, intensity ${Math.abs(delta)}.`,
        ),
      };
    }),

  flattenTerrain: (coord) =>
    set((state) => {
      const tile = state.tiles[coord.y]?.[coord.x];
      if (!canTerraformTile(tile)) {
        return { ...pushLog(state, "Clear land before flattening it.") };
      }

      const targetHeight = tile.height;
      const tiles = createFlattenTiles(state.tiles, coord, state.terraformBrushSize, state.terraformIntensity);
      if (!tiles) {
        return { ...pushLog(state, "Clear land before flattening it.") };
      }

      return {
        tiles,
        terrainPreviewTiles: null,
        terrainUndoStack: [],
        selectedTile: coord,
        ...pushLog(
          state,
          `Flattened terrain around ${coord.x}, ${coord.y} toward level ${targetHeight}.`,
        ),
      };
    }),

	  regenerateWorld: (seed, worldSize) =>
	    set((state) => createStarterScenario(seed || DEFAULT_WORLD_SEED, worldSize ?? state.worldSize ?? "small")),

  selectStopForRoute: (stopId) =>
    set((state) => {
      if (state.selectedRouteId) {
        const route = state.routes.find((candidate) => candidate.id === state.selectedRouteId);
        if (!route) {
          return { selectedRouteId: null, ...pushLog(state, "Could not find selected route.") };
        }

        if (route.stopIds.at(-1) === stopId) {
          return { ...pushLog(state, "That stop is already the last waypoint.") };
        }

        const stopIds = [...route.stopIds, stopId];
        const path = computeRoutePath(state.tiles, state.roadAlignments, state.stops, stopIds);
        if (!path) {
          return { ...pushLog(state, "No connected road path to that waypoint.") };
        }

        const routes = state.routes.map((candidate) =>
          candidate.id === route.id ? { ...candidate, stopIds, path } : candidate,
        );
        return {
          routes,
          routeDraftStopIds: [],
          ...pushLog(state, `Added waypoint ${stopIds.length} to ${route.name}.`),
          ...pushDebug(state, "route", "Waypoint appended", { routeId: route.id, stopId, stopIds, pathLength: path.length }),
        };
      }

      if (state.routeDraftStopIds.at(-1) === stopId) {
        return {
          ...pushLog(state, "Choose a different next stop."),
          ...pushDebug(state, "route", "Route draft rejected: duplicate stop", {
            stopId,
            draftStopIds: state.routeDraftStopIds,
          }),
        };
      }

      const draft = [...state.routeDraftStopIds, stopId];
      if (draft.length < 2) {
        return {
          routeDraftStopIds: draft,
          ...pushLog(state, "First stop selected. Pick the next stop."),
          ...pushDebug(state, "route", "Route draft first stop selected", { stopId }),
        };
      }

      const path = computeRoutePath(state.tiles, state.roadAlignments, state.stops, draft);
      const first = state.stops.find((stop) => stop.id === draft[0]);
      const last = state.stops.find((stop) => stop.id === stopId);

      if (!first || !last) {
        return {
          routeDraftStopIds: [],
          ...pushLog(state, "Could not find those stops."),
          ...pushDebug(state, "route", "Route creation failed: missing selected stop", {
            stopIds: draft,
            knownStopIds: state.stops.map((stop) => stop.id),
          }),
        };
      }

      if (!path) {
        return {
          routeDraftStopIds: [],
          ...pushLog(state, "No connected road path between those waypoints."),
          ...pushDebug(state, "route", "Route creation failed: no connected waypoint path", {
            stopIds: draft,
            roadAlignments: state.roadAlignments.length,
            roadAlignmentIds: state.roadAlignments.map((alignment) => alignment.id),
          }),
        };
      }

      const route: Route = {
        id: `route-${state.routes.length + 1}`,
        name: `Route ${state.routes.length + 1}`,
        stopIds: draft,
        path,
      };

      return {
        routes: [...state.routes, route],
        routeDraftStopIds: [],
        selectedRouteId: route.id,
        selectedTool: "create-route",
        ...pushLog(state, `${route.name} created. Pick more stops to add waypoints.`),
        ...pushDebug(state, "route", "Route created", {
          routeId: route.id,
          stopIds: draft,
          pathLength: path.length,
        }),
      };
    }),

  removeRoute: (routeId) =>
    set((state) => ({
      routes: state.routes.filter((route) => route.id !== routeId),
      buses: state.buses.map((bus) => (bus.routeId === routeId ? { ...bus, routeId: null, status: "in-depot" as const, speed: 0 } : bus)),
      selectedRouteId: state.selectedRouteId === routeId ? null : state.selectedRouteId,
      ...pushLog(state, "Removed route."),
    })),

  appendStopToRoute: (routeId, stopId) =>
    set((state) => {
      const route = state.routes.find((candidate) => candidate.id === routeId);
      if (!route) {
        return { ...pushLog(state, "Could not find that route.") };
      }

      const stopIds = [...route.stopIds, stopId];
      const path = computeRoutePath(state.tiles, state.roadAlignments, state.stops, stopIds);
      if (!path) {
        return { ...pushLog(state, "No connected road path to that waypoint.") };
      }

      return {
        routes: state.routes.map((candidate) => (candidate.id === routeId ? { ...candidate, stopIds, path } : candidate)),
        selectedRouteId: routeId,
        ...pushLog(state, `Added waypoint ${stopIds.length} to ${route.name}.`),
      };
    }),

  removeRouteWaypoint: (routeId, index) =>
    set((state) => {
      const route = state.routes.find((candidate) => candidate.id === routeId);
      if (!route) {
        return { ...pushLog(state, "Could not find that route.") };
      }

      if (route.stopIds.length <= 2) {
        return { ...pushLog(state, "Routes need at least two waypoints.") };
      }

      const stopIds = route.stopIds.filter((_, candidateIndex) => candidateIndex !== index);
      const path = computeRoutePath(state.tiles, state.roadAlignments, state.stops, stopIds);
      if (!path) {
        return { ...pushLog(state, "Removing that waypoint disconnects the route.") };
      }

      return {
        routes: state.routes.map((candidate) => (candidate.id === routeId ? { ...candidate, stopIds, path } : candidate)),
        selectedRouteId: routeId,
        ...pushLog(state, `Removed waypoint from ${route.name}.`),
      };
    }),

  moveRouteWaypoint: (routeId, index, direction) =>
    set((state) => {
      const route = state.routes.find((candidate) => candidate.id === routeId);
      if (!route) {
        return { ...pushLog(state, "Could not find that route.") };
      }

      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= route.stopIds.length) {
        return {};
      }

      const stopIds = [...route.stopIds];
      const moved = stopIds[index];
      stopIds[index] = stopIds[targetIndex];
      stopIds[targetIndex] = moved;
      const path = computeRoutePath(state.tiles, state.roadAlignments, state.stops, stopIds);
      if (!path) {
        return { ...pushLog(state, "That waypoint order disconnects the route.") };
      }

      return {
        routes: state.routes.map((candidate) => (candidate.id === routeId ? { ...candidate, stopIds, path } : candidate)),
        selectedRouteId: routeId,
        ...pushLog(state, `Reordered ${route.name}.`),
      };
    }),

  buyBus: () =>
    set((state) => {
      const busCapacity = state.depots.reduce((total, depot) => total + depot.capacity, 0);
      if (busCapacity <= 0) {
        return { ...pushLog(state, "Build a bus depot before buying buses.") };
      }

      if (state.buses.length >= busCapacity) {
        return { ...pushLog(state, `All depot bays are full (${state.buses.length}/${busCapacity}).`) };
      }

      if (!canAfford(state, COSTS.BUS)) {
        return { ...pushLog(state, "Not enough money to buy a bus.") };
      }

      const depot = state.depots[0];
      const route = [...state.routes].sort(
        (a, b) =>
          state.buses.filter((bus) => bus.routeId === a.id).length -
          state.buses.filter((bus) => bus.routeId === b.id).length,
      )[0];
	      const busNumber = state.buses.length + 1;
	      const parking = getDepotParkingCoord(
	        state.tiles,
	        depot,
	        state.buses.filter((bus) => bus.depotId === depot.id && bus.status === "in-depot").length,
	      );
	      const bus: Bus = {
	        id: `bus-${busNumber}`,
	        routeId: route?.id ?? null,
        x: parking.x,
        y: parking.y,
        passengers: 0,
        fareMultiplier: 1,
        tripFarePerPassenger: undefined,
        energy: 100,
        maxEnergy: 100,
        speed: 0,
        fuel: "steam",
        status: "in-depot",
        depotId: depot.id,
        direction: 1,
        pathIndex: 0,
        progress: 0,
      };

      return {
        money: state.money - COSTS.BUS,
        buses: [...state.buses, bus],
        selectedBusId: bus.id,
        selectedTile: null,
        ...pushLog(state, `Bus ${busNumber} purchased in ${depot.name}${route ? ` and assigned to ${route.name}` : ""}.`),
      };
    }),

  tick: (deltaSeconds) =>
    set((state) => {
      const clampedDelta = Math.min(deltaSeconds, 0.1);
      let passengerSpawnTimer = state.passengerSpawnTimer + clampedDelta;
      let stops = state.stops;
      let money = state.money;
      const logs: GameLog[] = [...state.logs];
      let nextLogId = state.nextLogId;

      if (passengerSpawnTimer >= PASSENGER_SPAWN_SECONDS) {
        passengerSpawnTimer = 0;
        stops = stops.map((stop) => stopWithPassengerCount(stop, stop.passengers + passengerSpawnCount(stop)));
      }

	      const reservedTraffic = new Map<string, string>();
	      const trafficConflictKeys = trafficConflictCoordKeys(state.tiles, state.roadAlignments, state.stops, state.depots);
	      state.buses.forEach((bus) => {
	        if (bus.status === "in-depot") {
	          return;
	        }
	
	        const path = activeBusPath(bus, state.routes);
	        reserveTrafficKeys(projectedBusTrafficKeys(bus, path, trafficConflictKeys), reservedTraffic, bus.id);
	      });

      let buses = state.buses.map((bus) => {
        if (bus.status === "in-depot") {
          const energy = Math.min(bus.maxEnergy, bus.energy + clampedDelta * 1.8);
          const route = bus.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : null;
          const depot = bus.depotId ? state.depots.find((candidate) => candidate.id === bus.depotId) : null;
          const canResumeAfterRefuel = Boolean(
            bus.autoRefuel &&
              route &&
              route.path.length > 1 &&
              depot &&
              energy >= bus.maxEnergy * BUS_AUTO_REFUEL_RESUME_THRESHOLD,
          );

          if (canResumeAfterRefuel && route && depot) {
            const depotPath = createDepotExitPath(state.tiles, state.roadAlignments, depot, route.path[0]);
            if (depotPath) {
              logs.unshift({
                id: nextLogId,
                text: `${bus.id} refueled and resumed ${route.name}.`,
              });
              nextLogId += 1;
              return {
                ...bus,
                energy,
                status: "leaving-depot" as const,
                depotPath,
                autoRefuel: false,
                direction: 1 as const,
                pathIndex: 0,
                progress: 0,
                paused: false,
              };
            }
          }

          return {
            ...bus,
            energy,
          };
        }

	        const reserveResult = (candidate: Bus) => {
	          if (candidate.status === "in-depot") {
	            return candidate;
	          }
	
	          reserveTrafficKeys(projectedBusTrafficKeys(candidate, activeBusPath(candidate, state.routes), trafficConflictKeys), reservedTraffic, candidate.id);
	          return candidate;
	        };
	        const canMoveTo = (candidate: Bus, path: Coord[]) =>
	          canOccupyTrafficKeys(projectedBusTrafficKeys(candidate, path, trafficConflictKeys), reservedTraffic, candidate.id) &&
	          !isTooCloseToAnotherBus(candidate, path, state.buses, state.routes);
	        const currentPath = activeBusPath(bus, state.routes);
	        projectedBusTrafficKeys(bus, currentPath, trafficConflictKeys).forEach((key) => {
	          if (reservedTraffic.get(key) === bus.id) {
	            reservedTraffic.delete(key);
	          }
	        });

	        if (bus.paused) {
	          return reserveResult({ ...bus, speed: 0 });
	        }

        if ((bus.turningRemainingSeconds ?? 0) > 0) {
          const turningRemainingSeconds = Math.max(0, (bus.turningRemainingSeconds ?? 0) - clampedDelta);
          return reserveResult({
            ...bus,
            speed: 0,
            turningRemainingSeconds: turningRemainingSeconds > 0 ? turningRemainingSeconds : undefined,
            turningDurationSeconds: turningRemainingSeconds > 0 ? bus.turningDurationSeconds : undefined,
            turnFromDirection: turningRemainingSeconds > 0 ? bus.turnFromDirection : undefined,
          });
        }

        if (bus.turnaroundPath) {
          const movedBus = advanceBusOnPath(bus, bus.turnaroundPath, clampedDelta);
          if (!canMoveTo(movedBus, bus.turnaroundPath)) {
            return reserveResult(waitBusInTraffic(bus));
          }

          const arrived = movedBus.pathIndex >= bus.turnaroundPath.length - 1 && movedBus.progress >= 1;
          if (!arrived) {
            return reserveResult(movedBus);
          }

          if (!bus.turnaroundReturning) {
            const returnPath = [...bus.turnaroundPath].reverse();
            return reserveResult(
              turnBusAtRouteEnd({
                ...movedBus,
                turnaroundPath: returnPath,
                turnaroundReturning: true,
              }),
            );
          }

          return reserveResult({
            ...movedBus,
            turnaroundPath: undefined,
            turnaroundReturning: undefined,
            pendingDirection: undefined,
            pathIndex: 0,
            progress: 0,
            speed: Math.min(movedBus.speed, BUS_SPEED_TILES_PER_SECOND * 0.45),
          });
        }

        if (bus.status === "in-service" && bus.energy <= bus.maxEnergy * BUS_AUTO_REFUEL_THRESHOLD) {
          const plan = createDepotReturnPlan(state, bus);
          if (plan) {
            logs.unshift({
              id: nextLogId,
              text: `${bus.id} is low on fuel and returning to ${plan.depot.name}.`,
            });
            nextLogId += 1;
            return reserveResult({
              ...bus,
              status: "to-depot" as const,
              depotId: plan.depot.id,
              depotPath: plan.path,
              autoRefuel: true,
              turnFromDirection: undefined,
              turningRemainingSeconds: undefined,
              turningDurationSeconds: undefined,
              turnaroundPath: undefined,
              turnaroundReturning: undefined,
              pendingDirection: undefined,
              direction: 1 as const,
              pathIndex: 0,
              progress: 0,
              dwellRemainingSeconds: undefined,
              dwellDurationSeconds: undefined,
            });
          }
        }
	
	        if (bus.status === "leaving-depot") {
          const depotPath = bus.depotPath ?? [];
	          if (depotPath.length < 2) {
	            const route = bus.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : null;
	            const start = route ? routeEndpointForDirection(route, 1) : null;
	            const targetStop = route ? targetStopForRouteDirection(state.stops, route, 1) : null;
	            return {
	              ...bus,
	              status: "in-service" as const,
	              depotPath: undefined,
		              legPath: route && start ? planBusLegPath(state, route, 1, start, null, targetStop) ?? route.path : bus.legPath,
	              autoRefuel: false,
              turnFromDirection: undefined,
              turningRemainingSeconds: undefined,
              turningDurationSeconds: undefined,
              turnaroundPath: undefined,
              turnaroundReturning: undefined,
              pendingDirection: targetStop?.side ?? undefined,
	              pathIndex: 0,
              progress: 0,
              speed: 0,
            };
	          }
	
	          const movedBus = advanceBusOnPath(bus, depotPath, clampedDelta);
	          if (!canMoveTo(movedBus, depotPath)) {
	            return reserveResult(waitBusInTraffic(bus));
	          }

          const arrived = movedBus.pathIndex >= depotPath.length - 1 && movedBus.progress >= 1;
          if (!arrived) {
            return reserveResult(movedBus);
          }

	          const route = bus.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : null;
	          const start = route ? { x: Math.round(movedBus.x), y: Math.round(movedBus.y) } : null;
	          const targetStop = route ? targetStopForRouteDirection(state.stops, route, 1) : null;
	          return reserveResult({
	            ...movedBus,
	            status: "in-service" as const,
	            depotPath: undefined,
		            legPath: route && start ? planBusLegPath(state, route, 1, start, null, targetStop) ?? route.path : movedBus.legPath,
            autoRefuel: false,
            turnFromDirection: undefined,
            turningRemainingSeconds: undefined,
            turningDurationSeconds: undefined,
            turnaroundPath: undefined,
            turnaroundReturning: undefined,
            pendingDirection: targetStop?.side ?? undefined,
	            pathIndex: 0,
            progress: 0,
            speed: Math.min(movedBus.speed, BUS_SPEED_TILES_PER_SECOND * 0.55),
          });
        }

        if (bus.status === "to-depot") {
          const depotPath = bus.depotPath ?? [];
          if (depotPath.length < 2) {
            return {
              ...bus,
              status: "in-depot" as const,
              pathIndex: 0,
              progress: 0,
              speed: 0,
              depotPath: undefined,
              turnFromDirection: undefined,
              turningRemainingSeconds: undefined,
              turningDurationSeconds: undefined,
              turnaroundPath: undefined,
              turnaroundReturning: undefined,
              pendingDirection: undefined,
            };
	          }
	
	          const movedBus = advanceBusOnPath(bus, depotPath, clampedDelta);
	          if (!canMoveTo(movedBus, depotPath)) {
	            return reserveResult(waitBusInTraffic(bus));
	          }

          const arrived = movedBus.pathIndex >= depotPath.length - 1 && movedBus.progress >= 1;
          if (!arrived) {
            return reserveResult(movedBus);
          }

	          const depot = state.depots.find((candidate) => candidate.id === bus.depotId) ?? state.depots[0];
	          const parking = depot ? getDepotParkingCoord(state.tiles, depot) : null;
	          return {
	            ...movedBus,
	            status: "in-depot" as const,
	            depotPath: undefined,
	            legPath: undefined,
	            autoRefuel: bus.autoRefuel,
	            turnFromDirection: undefined,
	            turningRemainingSeconds: undefined,
	            turningDurationSeconds: undefined,
	            turnaroundPath: undefined,
	            turnaroundReturning: undefined,
	            pendingDirection: undefined,
	            x: parking ? parking.x : movedBus.x,
	            y: parking ? parking.y : movedBus.y,
	            pathIndex: 0,
	            progress: 0,
	            speed: 0,
	          };
        }

        const route = bus.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : null;
        if (!route || route.path.length < 2) {
          return reserveResult(bus);
        }

        if ((bus.dwellRemainingSeconds ?? 0) > 0) {
          const dwellRemainingSeconds = Math.max(0, (bus.dwellRemainingSeconds ?? 0) - clampedDelta);
          if (dwellRemainingSeconds > 0) {
            return reserveResult({ ...bus, dwellRemainingSeconds, speed: 0 });
          }

          const serviced = serviceBusAtStop({ ...bus, dwellRemainingSeconds: 0 }, route, stops);
          stops = serviced.stops;

          if (serviced.delivered > 0) {
            const earned = serviced.delivered * serviced.farePerPassenger;
            money += earned;
            logs.unshift({
              id: nextLogId,
              text: `Delivered ${serviced.delivered} passengers for $${earned} ($${serviced.farePerPassenger}/pax, ${Math.round(serviced.fareMultiplier * 100)}% fare).`,
            });
            nextLogId += 1;
          }

	          const nextLeg = planNextRouteLeg(state, route, serviced.bus, serviced.servedStopId);
          if (nextLeg) {
            return reserveResult(nextLeg);
          }

	          const turnaroundPath = findTurnaroundPathFromRouteEnd(state.tiles, route, serviced.bus);
	          const routeEnd = activeBusPath(serviced.bus, [route]).at(-1);
	          if (!turnaroundPath && !canTurnAtRoadEnd(state.tiles, routeEnd)) {
	            logs.unshift({
	              id: nextLogId,
	              text: `${bus.id} needs a way around or road beyond the terminal stop leading to a dead-end before it can reverse.`,
	            });
            nextLogId += 1;
            return reserveResult(holdBusAtBlockedRouteEnd(serviced.bus));
          }

          return reserveResult(turnaroundPath ? sendBusToTurnaroundEnd(serviced.bus, turnaroundPath) : turnBusAtRouteEnd(serviced.bus));
        }

		        const directionalPath = activeBusPath(bus, [route]);
		        const movedBus = advanceBus(bus, route, clampedDelta);
		        if (!canMoveTo(movedBus, directionalPath)) {
		          return reserveResult(waitBusInTraffic(bus));
		        }
	
	        const arrived = movedBus.pathIndex >= directionalPath.length - 1 && movedBus.progress >= 1;

	        if (!arrived) {
	          return reserveResult(movedBus);
	        }
	
        const arrivedBus = movedBus.pendingDirection
          ? { ...movedBus, serviceSide: movedBus.pendingDirection, pendingDirection: undefined }
          : movedBus;
        const exchange = busExchangeAtStop(arrivedBus, route, stops);
        if (!exchange.canServe) {
          const correctionLoop = planStopSideCorrectionLoop(state, route, arrivedBus);
          if (correctionLoop) {
            logs.unshift({
              id: nextLogId,
              text: `${bus.id} is looping around to approach the stop from the service side.`,
            });
            nextLogId += 1;
            return reserveResult(correctionLoop);
          }

          const nextLeg = planNextRouteLeg(state, route, arrivedBus);
          if (nextLeg) {
            logs.unshift({
              id: nextLogId,
              text: `${bus.id} passed a stop on the wrong side and recalculated a way around.`,
            });
            nextLogId += 1;
            return reserveResult(nextLeg);
          }

          const turnaroundPath = findTurnaroundPathFromRouteEnd(state.tiles, route, arrivedBus);
          const routeEnd = activeBusPath(arrivedBus, [route]).at(-1);
          const canEndTurn = canTurnAtRoadEnd(state.tiles, routeEnd);
          logs.unshift({
            id: nextLogId,
            text: turnaroundPath
              ? `${bus.id} reached a stop on the wrong side and is continuing to the road end.`
              : canEndTurn
                ? `${bus.id} reached a stop on the wrong side and is turning at the road end.`
                : `${bus.id} reached a stop on the wrong side. Extend road beyond the stop to a dead-end or flip the stop side.`,
          });
          nextLogId += 1;
          if (turnaroundPath) {
            return reserveResult(sendBusToTurnaroundEnd(arrivedBus, turnaroundPath));
          }

          return reserveResult(canEndTurn ? turnBusAtRouteEnd(arrivedBus) : holdBusAtBlockedRouteEnd(arrivedBus));
        }

        const dwellSeconds = busDwellSecondsForExchange(exchange.loaded, exchange.unloaded);
        return reserveResult({
          ...arrivedBus,
          legPath: undefined,
          speed: 0,
          dwellRemainingSeconds: dwellSeconds,
          dwellDurationSeconds: dwellSeconds,
        });
      });

      buses = buses.map((bus) => {
        if (Number.isFinite(bus.x) && Number.isFinite(bus.y)) {
          return bus;
        }

	        return {
	          ...bus,
	          x: Math.floor(state.worldBounds.width / 2),
	          y: Math.floor(state.worldBounds.height / 2),
	        };
      });

      return {
        money,
        stops,
        buses,
        logs: logs.slice(0, 5),
        nextLogId,
        passengerSpawnTimer,
      };
    }),
  }),
    {
      name: SAVE_STORAGE_KEY,
      version: 1,
		      storage: createDebouncedPersistStorage(),
	      partialize: (state) => persistedGameState(state),
	      skipHydration: true,
	      merge: (persisted, current) => {
        const saved = persisted as Partial<PersistedGameState> | undefined;
        if (!saved) {
          return current;
        }
	        const roadAlignments = saved.roadAlignments ?? current.roadAlignments;
	        const tiles = saved.tiles ? cloneTilesForRoadAlignments(saved.tiles, roadAlignments) : current.tiles;
	        const worldSize = saved.worldSize ?? current.worldSize ?? "small";
	        const worldBounds = saved.worldBounds ?? (saved.tiles ? worldBoundsFromTiles(saved.tiles) : worldBoundsForSize(worldSize));
	
	        return {
	          ...current,
	          ...saved,
	          tiles,
	          roadAlignments,
	          worldSize,
	          worldBounds,
          terrainPreviewTiles: null,
          terrainUndoStack: [],
          roadDraftPoints: saved.roadDraftPoints ?? [],
          routeDraftStopIds: saved.routeDraftStopIds ?? [],
          busLocateRequest: null,
          busCameraViewport: null,
          busCameraViewports: {},
        };
      },
    },
  ),
);
