export type TileType = "grass" | "water";
export type WorldSize = "small" | "medium" | "big";

export type Tool =
  | "select"
  | "build-road"
  | "remove-road"
  | "build-stop"
  | "build-depot"
  | "buy-bus"
  | "create-route"
  | "terrain";

export interface Coord {
  x: number;
  y: number;
}

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
  zoom?: number;
}

export interface WorldBounds {
  width: number;
  height: number;
}

export interface Tile extends Coord {
  type: TileType;
  height: number;
  road: boolean;
  stopId?: string;
  depotId?: string;
}

export type RoadType = "dirt" | "paved";

export type TransportMode = "road" | "rail";

export interface TransportNode extends Coord {
  id: string;
}

export interface TransportSegment {
  id: string;
  name: string;
  mode: TransportMode;
  nodeIds: string[];
  controlPoints: Coord[];
  curveRadii?: number[];
  path: Coord[];
  roadType?: RoadType;
}

export type RoadAlignment = TransportSegment;

export interface BusStop extends Coord {
  id: string;
  name: string;
  roadAlignmentId?: string;
  roadPathFraction?: number;
  side: 1 | -1;
  passengers: number;
  farePercent?: number;
  appeal?: number;
  waitHistory?: number[];
}

export interface BusDepot extends Coord {
  id: string;
  name: string;
  capacity: number;
}

export interface City extends Coord {
  id: string;
  name: string;
  population: number;
  discovered: boolean;
}

export type IndustryType = "forest-camp" | "fishery" | "workshop";

export interface Industry extends Coord {
  id: string;
  name: string;
  type: IndustryType;
  produces: string;
  demand?: string;
  discovered: boolean;
}

export interface Route {
  id: string;
  name: string;
  stopIds: string[];
  path: Coord[];
}

export type BusStatus = "in-depot" | "leaving-depot" | "in-service" | "to-depot";

export interface Bus {
  id: string;
  routeId: string | null;
  x: number;
  y: number;
  passengers: number;
  fareMultiplier?: number;
  tripFarePerPassenger?: number;
  energy: number;
  maxEnergy: number;
  speed: number;
  fuel: "steam";
  status: BusStatus;
  paused?: boolean;
  autoRefuel?: boolean;
  depotId?: string;
  depotPath?: Coord[];
  legPath?: Coord[];
  turnaroundPath?: Coord[];
  turnaroundReturning?: boolean;
  pendingDirection?: 1 | -1;
  serviceSide?: 1 | -1;
  targetStopId?: string;
  direction: 1 | -1;
  pathIndex: number;
  progress: number;
  turnFromDirection?: 1 | -1;
  turningRemainingSeconds?: number;
  turningDurationSeconds?: number;
  dwellRemainingSeconds?: number;
  dwellDurationSeconds?: number;
}

export interface GameLog {
  id: number;
  text: string;
}

export interface DebugEvent {
  id: number;
  time: number;
  tag: "road" | "route" | "stop" | "bus" | "tool" | "terrain" | "system";
  message: string;
  data?: Record<string, unknown>;
}

export interface GameState {
  money: number;
  tiles: Tile[][];
  terrainPreviewTiles: Tile[][] | null;
  terrainUndoStack: Tile[][][];
  selectedTool: Tool;
  hoveredTile: Coord | null;
  selectedTile: Coord | null;
  selectedRoadAlignmentId: string | null;
  selectedRouteId: string | null;
  selectedBusId: string | null;
  openBusPanelIds: string[];
  showGrid: boolean;
  showShadows: boolean;
  busCameraFollowId: string | null;
  busLocateRequest: { busId: string; id: number } | null;
  busCameraViewport: ScreenRect | null;
  busCameraViewports: Record<string, ScreenRect>;
  terraformBrushSize: number;
  terraformIntensity: number;
  roadDraftPoints: Coord[];
  transportNodes: TransportNode[];
  roadAlignments: RoadAlignment[];
  routeDraftStopIds: string[];
  stops: BusStop[];
  depots: BusDepot[];
  cities: City[];
  industries: Industry[];
  routes: Route[];
  buses: Bus[];
  logs: GameLog[];
  debugEvents: DebugEvent[];
  worldSeed: string;
  worldSize: WorldSize;
  worldBounds: WorldBounds;
  passengerSpawnTimer: number;
  nextLogId: number;
  nextDebugEventId: number;
}
