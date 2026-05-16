"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArcRotateCamera,
  Color3,
  Color4,
  DirectionalLight,
  Engine,
  Effect,
  HemisphericLight,
  Mesh,
  MeshBuilder,
  SceneLoader,
  ShaderMaterial,
  VertexData,
  PointerEventTypes,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  Viewport,
} from "@babylonjs/core";
import "@babylonjs/loaders/glTF";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { TILE_SIZE, WATER_LEVEL, WORLD_SIZE_PRESETS } from "@/lib/game/constants";
import { buildRoadPlan, createRoadEarthworkPlan } from "@/lib/game/roadPlanning";
import { useGameStore } from "@/lib/game/store";
import type { City, Coord, GameState, Industry, RoadAlignment, Tile, WorldBounds } from "@/lib/game/types";

const ROAD_WIDTH = 0.7;
const ROAD_HEIGHT = 0.045;
const ROAD_STRIPE_WIDTH = 0.02;
const ROAD_STRIPE_HEIGHT = 0.014;
const ROAD_SURFACE_ELEVATION = 0.072;
const ROAD_STRIPE_ELEVATION = 0.112;
const ROAD_PICK_ELEVATION = 0.18;
const BUS_BODY_ELEVATION = ROAD_SURFACE_ELEVATION + 0.115;
const BUS_IDLE_ELEVATION = ROAD_SURFACE_ELEVATION + 0.125;
const BUS_LANE_OFFSET = ROAD_WIDTH * 0.22;
const ROAD_DASH_LENGTH = 0.24;
const ROAD_DASH_GAP = 0.22;
const ROAD_JUNCTION_MARKING_CLEARANCE = 0.56;
const GAME_TICK_SECONDS = 1 / 30;
const STOP_ROAD_EDGE_OFFSET = ROAD_WIDTH * 0.66;
const ROAD_CONTACT_SHADOW_ELEVATION = ROAD_SURFACE_ELEVATION + 0.012;
const BUS_PANEL_CAMERA_MIN_RADIUS = 2.55;
const BUS_PANEL_CAMERA_DEFAULT_RADIUS = 5.1;
const MAIN_CAMERA_WHEEL_DELTA_PERCENTAGE = 0.012;
const MAIN_CAMERA_PANNING_SENSIBILITY = 240;
const MAIN_CAMERA_INERTIA = 0.86;
const MAIN_CAMERA_PANNING_INERTIA = 0.78;
const PANEL_CAMERA_WHEEL_FACTOR = 1.055;
const PANEL_CAMERA_PAN_SCALE = 0.00165;
const BUS_MODEL_URL = "/models/bus.glb";
const TERRAIN_HEIGHT_STEP = 0.085;
const WATER_SURFACE_Y = WATER_LEVEL * TERRAIN_HEIGHT_STEP + 0.07;
const WATER_TILE_OVERLAP = 0.035;
const METERS_PER_TILE = 16;
const metersToWorld = (meters: number) => meters / METERS_PER_TILE;
const scaleToRoadWidth = (modelWidth: number, roadWidthRatio = 1) => (ROAD_WIDTH * roadWidthRatio) / modelWidth;
const VISUAL_SCALE = {
  stop: scaleToRoadWidth(0.54, 0.37),
  depot: scaleToRoadWidth(1.82, 2.7),
  place: scaleToRoadWidth(1.08, 1.55),
  bus: 1,
} as const;
const VEHICLE_DIMENSIONS = {
  bus: {
    width: metersToWorld(2.55),
    length: metersToWorld(11.2),
    height: metersToWorld(3.05),
    roofHeight: metersToWorld(0.58),
    wheelWidth: metersToWorld(0.42),
    wheelLength: metersToWorld(0.72),
    wheelHeight: metersToWorld(0.62),
  },
} as const;

type TerrainMaterialKey = "grassLow" | "grass" | "grassAlt" | "forest" | "dirt" | "sand" | "rock" | "snow" | "water";

function createTerrainColorMaterial(scene: Scene) {
  Effect.ShadersStore.terrainColorVertexShader = `
    precision highp float;
    attribute vec3 position;
    attribute vec4 color;
    uniform mat4 worldViewProjection;
    varying vec4 vColor;

    void main(void) {
      vColor = color;
      gl_Position = worldViewProjection * vec4(position, 1.0);
    }
  `;

  Effect.ShadersStore.terrainColorFragmentShader = `
    precision highp float;
    varying vec4 vColor;

    void main(void) {
      gl_FragColor = vColor;
    }
  `;

  const material = new ShaderMaterial(
    "terrain-color",
    scene,
    { vertex: "terrainColor", fragment: "terrainColor" },
    {
      attributes: ["position", "color"],
      uniforms: ["worldViewProjection"],
    },
  );
  material.backFaceCulling = false;
  return material;
}

async function createGameEngine(canvas: HTMLCanvasElement) {
  try {
    return new Engine(canvas, true, {
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
      stencil: true,
    });
  } catch {
    return new Engine(canvas, true, { antialias: true, preserveDrawingBuffer: true, stencil: true });
  }
}

function optimizeStaticMesh<T extends AbstractMesh>(mesh: T) {
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;
  mesh.doNotSyncBoundingInfo = true;
  mesh.freezeWorldMatrix();
  return mesh;
}

function optimizePickableMesh<T extends AbstractMesh>(mesh: T) {
  mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
  return mesh;
}

async function loadBusModelTemplate(scene: Scene) {
  try {
    const result = await SceneLoader.ImportMeshAsync("", "", BUS_MODEL_URL, scene);
    const template = new TransformNode("bus-glb-template", scene);

    result.meshes.forEach((mesh) => {
      if (!mesh.parent) {
        mesh.parent = template;
      }
      mesh.isPickable = false;
    });

    result.transformNodes.forEach((node) => {
      if (!node.parent) {
        node.parent = template;
      }
    });

    template.setEnabled(false);
    return template;
  } catch (error) {
    console.warn("Could not load bus GLB model.", error);
    return null;
  }
}

function attachGameCameraControls(camera: ArcRotateCamera) {
  camera.attachControl(false, false, 2);
  const pointerInput = camera.inputs.attached.pointers;
  if (pointerInput) {
    (pointerInput as unknown as { buttons: number[] }).buttons = [0, 1, 2];
  }
}

function mapBounds(tiles: Tile[][] | undefined): WorldBounds {
  return {
    width: tiles?.[0]?.length ?? WORLD_SIZE_PRESETS.small.width,
    height: tiles?.length ?? WORLD_SIZE_PRESETS.small.height,
  };
}

function worldPosition(coord: Coord, y = 0, bounds: WorldBounds = WORLD_SIZE_PRESETS.small) {
  return new Vector3((coord.x - bounds.width / 2) * TILE_SIZE, y, (coord.y - bounds.height / 2) * TILE_SIZE);
}

function terrainGroundY(tile: Tile | undefined) {
  return tile ? tile.height * TERRAIN_HEIGHT_STEP : 0;
}

function terrainSurfaceY(tile: Tile | undefined) {
  if (!tile) {
    return 0;
  }

  return tile.type === "water" ? WATER_SURFACE_Y : tile.height * TERRAIN_HEIGHT_STEP;
}

function terrainSurfaceYAtCoord(tiles: Tile[][] | undefined, coord: Coord) {
  if (!tiles) {
    return 0;
  }

  const bounds = mapBounds(tiles);
  const x0 = Math.max(0, Math.min(bounds.width - 1, Math.floor(coord.x)));
  const y0 = Math.max(0, Math.min(bounds.height - 1, Math.floor(coord.y)));
  const x1 = Math.max(0, Math.min(bounds.width - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(bounds.height - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, coord.x - x0));
  const ty = Math.max(0, Math.min(1, coord.y - y0));
  const top = terrainSurfaceY(tiles[y0]?.[x0]) * (1 - tx) + terrainSurfaceY(tiles[y0]?.[x1]) * tx;
  const bottom = terrainSurfaceY(tiles[y1]?.[x0]) * (1 - tx) + terrainSurfaceY(tiles[y1]?.[x1]) * tx;
  return top * (1 - ty) + bottom * ty;
}

function smoothedTerrainSurfaceYAtCoord(tiles: Tile[][] | undefined, coord: Coord) {
  if (!tiles) {
    return 0;
  }

  const bounds = mapBounds(tiles);
  const centerX = Math.max(0, Math.min(bounds.width - 1, Math.round(coord.x)));
  const centerY = Math.max(0, Math.min(bounds.height - 1, Math.round(coord.y)));
  let total = 0;
  let weightTotal = 0;

  for (let y = centerY - 1; y <= centerY + 1; y += 1) {
    for (let x = centerX - 1; x <= centerX + 1; x += 1) {
      const tile = tiles[y]?.[x];
      if (!tile) {
        continue;
      }

      const weight = x === centerX && y === centerY ? 3 : 1;
      total += terrainSurfaceY(tile) * weight;
      weightTotal += weight;
    }
  }

  return weightTotal > 0 ? total / weightTotal : terrainSurfaceYAtCoord(tiles, coord);
}

function roadProfileSurfaceYAtCoord(tiles: Tile[][] | undefined, profilePath: Coord[] | undefined, coord: Coord) {
  if (!tiles || !profilePath || profilePath.length === 0) {
    return terrainSurfaceYAtCoord(tiles, coord);
  }

  if (profilePath.length === 1) {
    return terrainSurfaceY(tiles[profilePath[0].y]?.[profilePath[0].x]);
  }

  let bestDistance = Number.POSITIVE_INFINITY;
  let bestHeight = terrainSurfaceYAtCoord(tiles, profilePath[0]);

  for (const point of profilePath) {
    const distance = coordDistance(coord, point);

    if (distance < bestDistance) {
      bestDistance = distance;
      bestHeight = smoothedTerrainSurfaceYAtCoord(tiles, point);
    }
  }

  return bestHeight;
}

function worldPositionOnTerrain(coord: Coord, tiles: Tile[][] | undefined, y = 0) {
  return worldPosition(coord, terrainSurfaceYAtCoord(tiles, coord) + y, mapBounds(tiles));
}

function worldPositionOnRoadProfile(coord: Coord, tiles: Tile[][] | undefined, profilePath: Coord[] | undefined, y = 0) {
  return worldPosition(coord, roadProfileSurfaceYAtCoord(tiles, profilePath, coord) + y, mapBounds(tiles));
}

function shortestAngleDelta(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function busPanelPose(state: GameState, busId: string) {
  const bus = state.buses.find((candidate) => candidate.id === busId);
  if (!bus) {
    return null;
  }

  return busVisualPose(state, bus);
}

function busPathForDirection(
  bus: GameState["buses"][number],
  route: GameState["routes"][number] | undefined,
  direction: 1 | -1,
) {
  if (bus.turnaroundPath) {
    return bus.turnaroundPath;
  }

  if ((bus.status === "to-depot" || bus.status === "leaving-depot") && bus.depotPath) {
    return bus.depotPath;
  }

  if (bus.legPath && bus.legPath.length > 1) {
    return bus.legPath;
  }

  if (!route) {
    return [];
  }

  return direction === 1 ? route.path : [...route.path].reverse();
}

function selectedBusTrajectoryPath(state: Pick<GameState, "selectedBusId" | "buses" | "routes">) {
  const bus = state.selectedBusId ? state.buses.find((candidate) => candidate.id === state.selectedBusId) : null;
  if (!bus) {
    return null;
  }

  const route = bus.routeId ? state.routes.find((candidate) => candidate.id === bus.routeId) : undefined;
  const path = busPathForDirection(bus, route, bus.direction);
  if (path.length < 2) {
    return null;
  }

  return {
    bus,
    path,
  };
}

function selectedBusTrajectorySignature(state: Pick<GameState, "selectedBusId" | "buses" | "routes">) {
  const trajectory = selectedBusTrajectoryPath(state);
  if (!trajectory) {
    return "";
  }

  const { bus, path } = trajectory;
  const pathKind = bus.turnaroundPath
    ? "turnaround"
    : bus.depotPath
      ? "depot"
      : bus.legPath && bus.legPath.length > 1
        ? "leg"
        : "route";
  return [
    bus.id,
    pathKind,
    bus.status,
    bus.direction,
    bus.targetStopId ?? "",
    path.map((point) => `${Math.round(point.x * 100) / 100},${Math.round(point.y * 100) / 100}`).join("|"),
  ].join(":");
}

function laneOffsetForRotation(rotationY: number) {
  return new Vector3(Math.cos(rotationY) * BUS_LANE_OFFSET, 0, -Math.sin(rotationY) * BUS_LANE_OFFSET);
}

function poseOnDirectionalPath(
  state: GameState,
  bus: GameState["buses"][number],
  route: GameState["routes"][number] | undefined,
  direction: 1 | -1,
  progressOverride?: number,
) {
  const directionalPath = busPathForDirection(bus, route, direction);
  const smoothPath = createRouteWorldPath(directionalPath, state.roadAlignments, BUS_BODY_ELEVATION, state.tiles);
  const tripProgress =
    progressOverride ?? (directionalPath.length > 1 ? progressAlongControlPath(directionalPath, bus.pathIndex, bus.progress) : 0);
  const pose =
    directionalPath.length > 1
      ? samplePath(smoothPath, tripProgress)
      : { position: worldPositionOnTerrain(bus, state.tiles, BUS_IDLE_ELEVATION), rotationY: 0, rotationX: 0 };

  return {
    ...pose,
    busPosition: pose.position.add(directionalPath.length > 1 ? laneOffsetForRotation(pose.rotationY) : Vector3.Zero()),
  };
}

function busVisualPose(state: GameState, bus: GameState["buses"][number]) {
  const route = state.routes.find((candidate) => candidate.id === bus.routeId);
  const turningDuration = bus.turningDurationSeconds ?? 0;
  const turningRemaining = bus.turningRemainingSeconds ?? 0;

  if (bus.turnaroundPath && bus.turnaroundReturning && turningDuration > 0 && turningRemaining > 0) {
    const nextPose = poseOnDirectionalPath(state, bus, route, bus.direction, 0);
    const t = 1 - turningRemaining / turningDuration;
    const eased = t * t * (3 - 2 * t);
    return {
      busPosition: nextPose.busPosition,
      rotationY: nextPose.rotationY + Math.PI + shortestAngleDelta(nextPose.rotationY + Math.PI, nextPose.rotationY) * eased,
      rotationX: nextPose.rotationX,
    };
  }

  if (route && bus.turnFromDirection && turningDuration > 0 && turningRemaining > 0) {
    const previousPose = poseOnDirectionalPath(state, bus, route, bus.turnFromDirection, 1);
    const nextPose = poseOnDirectionalPath(state, bus, route, bus.direction, 0);
    const t = 1 - turningRemaining / turningDuration;
    const eased = t * t * (3 - 2 * t);
    const rotationY = previousPose.rotationY + shortestAngleDelta(previousPose.rotationY, nextPose.rotationY) * eased;
    return {
      busPosition: Vector3.Lerp(previousPose.busPosition, nextPose.busPosition, eased),
      rotationY,
      rotationX: previousPose.rotationX + (nextPose.rotationX - previousPose.rotationX) * eased,
    };
  }

  return poseOnDirectionalPath(state, bus, route, bus.direction);
}

function centerMainCameraOnBus(camera: ArcRotateCamera, state: GameState, busId: string) {
  const pose = busPanelPose(state, busId);
  if (!pose) {
    return;
  }

  const target = camera.target.clone();
  target.x = pose.busPosition.x;
  target.y = pose.busPosition.y;
  target.z = pose.busPosition.z;
  camera.setTarget(target);
}

function busContactShadowPose(state: GameState, busId: string) {
  const bus = state.buses.find((candidate) => candidate.id === busId);
  if (!bus || bus.status === "in-depot") {
    return bus ? { position: worldPositionOnTerrain(bus, state.tiles, 0.016), rotationY: 0 } : null;
  }

  const pose = busPanelPose(state, busId);
  if (!pose) {
    return { position: worldPositionOnTerrain(bus, state.tiles, ROAD_CONTACT_SHADOW_ELEVATION), rotationY: 0 };
  }

  return {
    position: new Vector3(
      pose.busPosition.x,
      pose.busPosition.y - BUS_BODY_ELEVATION + ROAD_CONTACT_SHADOW_ELEVATION,
      pose.busPosition.z,
    ),
    rotationY: pose.rotationY,
  };
}

function syncFollowBusPreviewCamera(
  camera: ArcRotateCamera,
  state: GameState,
  busId: string,
  targetOffset = Vector3.Zero(),
  lastTargets?: Map<string, Vector3>,
) {
  const pose = busPanelPose(state, busId);
  if (!pose) {
    return;
  }

  const target = pose.busPosition.add(new Vector3(0, 0.36, 0)).add(targetOffset);
  const previousTarget = lastTargets?.get(busId);
  if (previousTarget) {
    const delta = target.subtract(previousTarget);
    camera.target.addInPlace(delta);
  }
  camera.setTarget(target);
  lastTargets?.set(busId, target.clone());
}

function syncCameraViewports(
  scene: Scene,
  mainCamera: ArcRotateCamera,
  panelCameras: Map<string, ArcRotateCamera>,
  state: GameState,
) {
  mainCamera.viewport = new Viewport(0, 0, 1, 1);
  scene.activeCamera = mainCamera;
  scene.cameraToUseForPointers = mainCamera;

  const viewports = state.busCameraViewports;
  const activeBusIds = new Set(Object.keys(viewports));

  for (const [busId, camera] of panelCameras) {
    if (!activeBusIds.has(busId)) {
      camera.dispose();
      panelCameras.delete(busId);
    }
  }

  const width = typeof window !== "undefined" ? window.innerWidth : 1;
  const height = typeof window !== "undefined" ? window.innerHeight : 1;
  const activeCameras: ArcRotateCamera[] = [mainCamera];

  Object.entries(viewports).forEach(([busId, rect]) => {
    let camera = panelCameras.get(busId);
    if (!camera) {
      const pose = busPanelPose(state, busId);
      camera = new ArcRotateCamera(
        `bus-panel-camera-${busId}`,
        pose ? -pose.rotationY - Math.PI / 2 : -Math.PI / 4,
        1.02,
        BUS_PANEL_CAMERA_DEFAULT_RADIUS,
        pose ? pose.busPosition.add(new Vector3(0, 0.36, 0)) : Vector3.Zero(),
        scene,
      );
      camera.lowerRadiusLimit = BUS_PANEL_CAMERA_MIN_RADIUS;
      camera.upperRadiusLimit = 30;
      camera.lowerBetaLimit = 0.45;
      camera.upperBetaLimit = 1.42;
      camera.detachControl();
      panelCameras.set(busId, camera);
    }

    camera.viewport = new Viewport(
      Math.max(0, Math.min(1, rect.x / width)),
      Math.max(0, Math.min(1, 1 - (rect.y + rect.height) / height)),
      Math.max(0.01, Math.min(1, rect.width / width)),
      Math.max(0.01, Math.min(1, rect.height / height)),
    );
    activeCameras.push(camera);
  });

  scene.activeCameras = activeCameras.length > 1 ? activeCameras : [];
}

function roadVisualCoord(coord: Coord) {
  return coord;
}

function roadWorldPosition(coord: Coord, y = 0, tiles?: Tile[][]) {
  return worldPositionOnTerrain(roadVisualCoord(coord), tiles, y);
}

function worldPointToCoord(point: Vector3, tiles: Tile[][] | undefined) {
  const bounds = mapBounds(tiles);
  return {
    x: Math.max(0, Math.min(bounds.width - 1, Math.round(point.x / TILE_SIZE + bounds.width / 2))),
    y: Math.max(0, Math.min(bounds.height - 1, Math.round(point.z / TILE_SIZE + bounds.height / 2))),
  };
}

function worldPointToRoadPoint(point: Vector3, tiles: Tile[][] | undefined) {
  const bounds = mapBounds(tiles);
  return {
    x: point.x / TILE_SIZE + bounds.width / 2,
    y: point.z / TILE_SIZE + bounds.height / 2,
  };
}

function pickGroundCoord(scene: Scene, tiles: Tile[][] | undefined) {
  const pick = scene.pick(scene.pointerX, scene.pointerY, (mesh) => mesh.name.startsWith("tile-"));
  return pick?.pickedPoint ? worldPointToCoord(pick.pickedPoint, tiles) : null;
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

function appendCurveCorner(path: Coord[], previous: Coord, current: Coord, next: Coord, preferredRadius: number) {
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

  const radius = Math.min(preferredRadius, incomingLength * 0.62, outgoingLength * 0.62);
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

function createSafeBezierPath(points: Coord[], curveRadii?: number[]) {
  if (points.length <= 2) {
    return points;
  }

  const isClosed = coordDistance(points[0], points[points.length - 1]) < 0.01;
  if (isClosed && points.length > 3) {
    const controls = points.slice(0, -1);
    const path: Coord[] = [];

    controls.forEach((current, index) => {
      const previous = controls[(index - 1 + controls.length) % controls.length];
      const next = controls[(index + 1) % controls.length];
      appendCurveCorner(path, previous, current, next, curveRadii?.[index] ?? 0.78);
    });

    if (path.length > 0) {
      addUniqueCoord(path, path[0]);
    }

    return path;
  }

  const path: Coord[] = [points[0]];

  for (let index = 1; index < points.length - 1; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const next = points[index + 1];
    appendCurveCorner(path, previous, current, next, curveRadii?.[index] ?? 0.78);
  }

  addUniqueCoord(path, points[points.length - 1]);
  return path;
}

function createControlWorldPath(points: Coord[], y: number, curveRadii?: number[], tiles?: Tile[][]) {
  const controls = points.map(roadVisualCoord);

  if (controls.length <= 1) {
    return controls.map((coord) => worldPositionOnTerrain(coord, tiles, y));
  }

  return projectCoordsToTerrain(createSafeBezierPath(controls, curveRadii), y, tiles);
}

function createControlWorldRoadPath(points: Coord[], y: number, curveRadii: number[] | undefined, tiles: Tile[][], profilePath: Coord[]) {
  const controls = points.map(roadVisualCoord);
  const visualPath = controls.length <= 1 ? controls : subdivideRoadCoords(createSafeBezierPath(controls, curveRadii));
  const sampledProfile = subdivideRoadCoords(createSafeBezierPath(profilePath.map(roadVisualCoord), curveRadii), 0.22);

  if (visualPath.length <= 1) {
    return visualPath.map((coord) => worldPositionOnRoadProfile(coord, tiles, sampledProfile, y));
  }

  return smoothPathElevation(
    visualPath.map((coord) => worldPositionOnRoadProfile(coord, tiles, sampledProfile, y)),
    1,
  );
}

function curveRadiusHandleCoord(points: Coord[], index: number, curveRadii?: number[]) {
  const isClosed = points.length > 3 && coordDistance(points[0], points[points.length - 1]) < 0.01;
  const controls = isClosed ? points.slice(0, -1) : points;
  const current = controls[index];
  const previous = isClosed ? controls[(index - 1 + controls.length) % controls.length] : controls[index - 1];
  const next = isClosed ? controls[(index + 1) % controls.length] : controls[index + 1];

  if (!previous || !current || !next) {
    return null;
  }

  const incomingLength = coordDistance(previous, current);
  const outgoingLength = coordDistance(current, next);
  if (incomingLength < 0.01 || outgoingLength < 0.01) {
    return null;
  }

  const incoming = normalizeCoordVector({ x: current.x - previous.x, y: current.y - previous.y });
  const outgoing = normalizeCoordVector({ x: next.x - current.x, y: next.y - current.y });
  const dot = incoming.x * outgoing.x + incoming.y * outgoing.y;
  if (dot > 0.985) {
    return null;
  }

  const radius = Math.min(curveRadii?.[index] ?? 0.78, incomingLength * 0.62, outgoingLength * 0.62);
  return {
    x: current.x + (-incoming.x + outgoing.x) * radius * 0.32,
    y: current.y + (-incoming.y + outgoing.y) * radius * 0.32,
  };
}

function curveRadiusAtControl(points: Coord[], index: number, curveRadii?: number[]) {
  const isClosed = points.length > 3 && coordDistance(points[0], points[points.length - 1]) < 0.01;
  const controls = isClosed ? points.slice(0, -1) : points;
  const current = controls[index];
  const previous = isClosed ? controls[(index - 1 + controls.length) % controls.length] : controls[index - 1];
  const next = isClosed ? controls[(index + 1) % controls.length] : controls[index + 1];

  if (!previous || !current || !next) {
    return null;
  }

  const incomingLength = coordDistance(previous, current);
  const outgoingLength = coordDistance(current, next);
  if (incomingLength < 0.01 || outgoingLength < 0.01) {
    return null;
  }

  return Math.min(curveRadii?.[index] ?? 0.78, incomingLength * 0.62, outgoingLength * 0.62);
}

function curveRadiusRingDiameter(radius: number) {
  return Math.max(0.48, Math.min(2.95, radius * 1.05));
}

function curveRadiusFromRingDragDistance(distance: number) {
  return distance / 0.525;
}

function createMaterial(scene: Scene, name: string, color: Color3) {
  const material = new StandardMaterial(name, scene);
  material.diffuseColor = color;
  material.specularColor = new Color3(0.03, 0.03, 0.03);
  return material;
}

interface RouteSpeedMaterials {
  fast: StandardMaterial;
  medium: StandardMaterial;
  slow: StandardMaterial;
}

function routeTurnAmount(points: Vector3[], index: number) {
  const before = points[Math.max(0, index - 4)];
  const current = points[index];
  const after = points[Math.min(points.length - 1, index + 4)];
  if (!before || !current || !after || before === current || after === current) {
    return 0;
  }

  const incoming = current.subtract(before);
  const outgoing = after.subtract(current);
  incoming.y = 0;
  outgoing.y = 0;
  const incomingLength = incoming.length();
  const outgoingLength = outgoing.length();
  if (incomingLength < 0.001 || outgoingLength < 0.001) {
    return 0;
  }

  const dot = Math.max(-1, Math.min(1, Vector3.Dot(incoming.normalize(), outgoing.normalize())));
  return Math.max(0, 1 - dot);
}

function routeSpeedMaterial(points: Vector3[], segmentIndex: number, materials: RouteSpeedMaterials) {
  const turnAmount = Math.max(routeTurnAmount(points, segmentIndex), routeTurnAmount(points, segmentIndex + 1));
  if (turnAmount > 0.36) {
    return materials.slow;
  }
  if (turnAmount > 0.11) {
    return materials.medium;
  }
  return materials.fast;
}

function addUniquePoint(points: Vector3[], point: Vector3) {
  const last = points.at(-1);
  if (!last || Vector3.DistanceSquared(last, point) > 0.0001) {
    points.push(point);
  }
}

function subdivideRoadCoords(points: Coord[], maxStep = 0.42) {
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

function smoothPathElevation(points: Vector3[], passes = 2) {
  if (points.length < 3) {
    return points;
  }

  let smoothed = points.map((point) => point.clone());

  for (let pass = 0; pass < passes; pass += 1) {
    smoothed = smoothed.map((point, index) => {
      if (index === 0 || index === smoothed.length - 1) {
        return point;
      }

      const previous = smoothed[index - 1];
      const next = smoothed[index + 1];
      return new Vector3(point.x, previous.y * 0.25 + point.y * 0.5 + next.y * 0.25, point.z);
    });
  }

  return smoothed;
}

function projectCoordsToTerrain(points: Coord[], y: number, tiles?: Tile[][]) {
  return smoothPathElevation(subdivideRoadCoords(points).map((coord) => worldPositionOnTerrain(coord, tiles, y)));
}

function createSoftenedWorldPath(path: Coord[], y: number, tiles?: Tile[][]) {
  const visualPath = path.map(roadVisualCoord);

  if (path.length < 3) {
    return projectCoordsToTerrain(visualPath, y, tiles);
  }

  const points: Vector3[] = [];
  const radius = 0.5;
  addUniquePoint(points, worldPositionOnTerrain(visualPath[0], tiles, y));

  for (let index = 1; index < path.length - 1; index += 1) {
    const previous = path[index - 1];
    const current = visualPath[index];
    const next = path[index + 1];
    const gridCurrent = path[index];
    const incoming = { x: Math.sign(gridCurrent.x - previous.x), y: Math.sign(gridCurrent.y - previous.y) };
    const outgoing = { x: Math.sign(next.x - gridCurrent.x), y: Math.sign(next.y - gridCurrent.y) };
    const isStraight = incoming.x === outgoing.x && incoming.y === outgoing.y;

    if (isStraight) {
      addUniquePoint(points, worldPositionOnTerrain(current, tiles, y));
      continue;
    }

    const before = {
      x: current.x - incoming.x * radius,
      y: current.y - incoming.y * radius,
    };
    const after = {
      x: current.x + outgoing.x * radius,
      y: current.y + outgoing.y * radius,
    };

    addUniquePoint(points, worldPositionOnTerrain(before, tiles, y));

    for (let step = 1; step <= 10; step += 1) {
      const t = step / 10;
      const inverse = 1 - t;
      const curved = {
        x: inverse * inverse * before.x + 2 * inverse * t * current.x + t * t * after.x,
        y: inverse * inverse * before.y + 2 * inverse * t * current.y + t * t * after.y,
      };
      addUniquePoint(points, worldPositionOnTerrain(curved, tiles, y));
    }
  }

  addUniquePoint(points, worldPositionOnTerrain(visualPath[visualPath.length - 1], tiles, y));
  return points;
}

function samplePath(points: Vector3[], progress: number) {
  if (points.length === 0) {
    return { position: Vector3.Zero(), rotationY: 0, rotationX: 0 };
  }

  if (points.length === 1) {
    return { position: points[0].clone(), rotationY: 0, rotationX: 0 };
  }

  const distances: number[] = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances[index] = distances[index - 1] + Vector3.Distance(points[index - 1], points[index]);
  }

  const total = distances.at(-1) ?? 0;
  const target = Math.max(0, Math.min(1, progress)) * total;

  for (let index = 1; index < distances.length; index += 1) {
    if (distances[index] < target) {
      continue;
    }

    const segmentDistance = distances[index] - distances[index - 1] || 1;
    const segmentProgress = (target - distances[index - 1]) / segmentDistance;
    const position = Vector3.Lerp(points[index - 1], points[index], segmentProgress);
    const tangent = points[index].subtract(points[index - 1]).normalize();
    const horizontalLength = Math.hypot(tangent.x, tangent.z);
    return {
      position,
      rotationY: Math.atan2(tangent.x, tangent.z),
      rotationX: -Math.atan2(tangent.y, horizontalLength),
    };
  }

  const final = points[points.length - 1];
  const beforeFinal = points[points.length - 2];
  const tangent = final.subtract(beforeFinal).normalize();
  const horizontalLength = Math.hypot(tangent.x, tangent.z);
  return {
    position: final.clone(),
    rotationY: Math.atan2(tangent.x, tangent.z),
    rotationX: -Math.atan2(tangent.y, horizontalLength),
  };
}

function createRouteWorldPath(routePath: Coord[], alignments: RoadAlignment[], y: number, tiles?: Tile[][]) {
  if (alignments.length === 0) {
    return createSoftenedWorldPath(routePath, y, tiles);
  }

  const routeCurveRadii = routePath.map((point) => {
    for (const alignment of alignments) {
      const index = alignment.controlPoints.findIndex((controlPoint) => coordDistance(controlPoint, point) < 0.01);
      if (index >= 0) {
        return alignment.curveRadii?.[index] ?? 0.78;
      }
    }

    return 0.78;
  });

  return createControlWorldPath(routePath, y, routeCurveRadii, tiles);
}

function progressAlongControlPath(path: Coord[], pathIndex: number, progress: number) {
  if (path.length < 2) {
    return 0;
  }

  const distances: number[] = [0];
  for (let index = 1; index < path.length; index += 1) {
    distances[index] = distances[index - 1] + Math.hypot(path[index].x - path[index - 1].x, path[index].y - path[index - 1].y);
  }

  const total = distances.at(-1) ?? 0;
  if (total <= 0) {
    return 0;
  }

  const segmentIndex = Math.max(0, Math.min(path.length - 2, pathIndex));
  const segmentDistance = distances[segmentIndex + 1] - distances[segmentIndex];
  const travelled = distances[segmentIndex] + segmentDistance * Math.max(0, Math.min(1, progress));

  return travelled / total;
}

function hasRoad(tiles: Tile[][], x: number, y: number) {
  return Boolean(tiles[y]?.[x]?.road);
}

function sceneState(state: GameState) {
  return state.terrainPreviewTiles ? { ...state, tiles: state.terrainPreviewTiles } : state;
}

function terrainSignature(state: Pick<GameState, "tiles" | "cities" | "industries" | "depots" | "stops">) {
  const tileSignature = state.tiles.flatMap((row) => row.map((tile) => `${tile.type}:${tile.height}`)).join("|");
  const placeSignature = [
    ...state.cities.map((city) => `c:${city.x},${city.y}`),
    ...state.industries.map((industry) => `i:${industry.type}:${industry.x},${industry.y}`),
    ...state.depots.map((depot) => `d:${depot.x},${depot.y}`),
    ...state.stops.map((stop) => `s:${stop.x},${stop.y}`),
  ].join("|");

  return `${tileSignature}::${placeSignature}`;
}

function terrainCornerY(tiles: Tile[][], cornerX: number, cornerY: number) {
  const candidates = [
    tiles[cornerY - 1]?.[cornerX - 1],
    tiles[cornerY - 1]?.[cornerX],
    tiles[cornerY]?.[cornerX - 1],
    tiles[cornerY]?.[cornerX],
  ].filter((tile): tile is Tile => Boolean(tile));

  if (candidates.length === 0) {
    return 0;
  }

  return candidates.reduce((total, tile) => total + terrainGroundY(tile), 0) / candidates.length;
}

function terrainCornerPosition(tiles: Tile[][], cornerX: number, cornerY: number) {
  const bounds = mapBounds(tiles);
  return new Vector3(
    (cornerX - 0.5 - bounds.width / 2) * TILE_SIZE,
    terrainCornerY(tiles, cornerX, cornerY),
    (cornerY - 0.5 - bounds.height / 2) * TILE_SIZE,
  );
}

function createTerrainSurfaceMesh(
  scene: Scene,
  parent: TransformNode,
  name: string,
  state: Pick<GameState, "tiles" | "cities" | "industries" | "depots" | "stops">,
  material: ShaderMaterial,
) {
  const tiles = state.tiles;
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];

  for (const row of tiles) {
    for (const tile of row) {
      const base = positions.length / 3;
      const corners = [
        { point: terrainCornerPosition(tiles, tile.x, tile.y), color: terrainCornerColor(state, tile.x, tile.y) },
        { point: terrainCornerPosition(tiles, tile.x + 1, tile.y), color: terrainCornerColor(state, tile.x + 1, tile.y) },
        { point: terrainCornerPosition(tiles, tile.x, tile.y + 1), color: terrainCornerColor(state, tile.x, tile.y + 1) },
        { point: terrainCornerPosition(tiles, tile.x + 1, tile.y + 1), color: terrainCornerColor(state, tile.x + 1, tile.y + 1) },
      ];

      corners.forEach(({ point, color }) => {
        positions.push(point.x, point.y, point.z);
        colors.push(color.r, color.g, color.b, color.a);
      });
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    }
  }

  if (positions.length === 0) {
    return null;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const mesh = new Mesh(name, scene);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.colors = colors;
  vertexData.uvs = uvs;
  vertexData.applyToMesh(mesh);
  mesh.useVertexColors = true;
  mesh.hasVertexAlpha = false;
  mesh.material = material;
  mesh.parent = parent;
  mesh.metadata = { terrain: true };
  return optimizePickableMesh(mesh);
}

function createWaterSurfaceMesh(scene: Scene, parent: TransformNode, tiles: Tile[][], material: StandardMaterial) {
  const positions: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];
  const bounds = mapBounds(tiles);

  for (const row of tiles) {
    for (const tile of row) {
      if (tile.type !== "water") {
        continue;
      }

      const x0 = (tile.x - 0.5 - bounds.width / 2) * TILE_SIZE - WATER_TILE_OVERLAP;
      const x1 = (tile.x + 0.5 - bounds.width / 2) * TILE_SIZE + WATER_TILE_OVERLAP;
      const z0 = (tile.y - 0.5 - bounds.height / 2) * TILE_SIZE - WATER_TILE_OVERLAP;
      const z1 = (tile.y + 0.5 - bounds.height / 2) * TILE_SIZE + WATER_TILE_OVERLAP;
      const base = positions.length / 3;

      positions.push(x0, WATER_SURFACE_Y, z0, x1, WATER_SURFACE_Y, z0, x0, WATER_SURFACE_Y, z1, x1, WATER_SURFACE_Y, z1);
      indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
    }
  }

  if (positions.length === 0) {
    return null;
  }

  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);

  const mesh = new Mesh("water-surface", scene);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.uvs = uvs;
  vertexData.applyToMesh(mesh);
  mesh.material = material;
  mesh.parent = parent;
  mesh.metadata = { terrain: true };
  mesh.isPickable = false;
  mesh.visibility = 0.95;
  return optimizeStaticMesh(mesh);
}

function hasWaterNearby(tiles: Tile[][], tile: Tile, radius: number) {
  for (let y = tile.y - radius; y <= tile.y + radius; y += 1) {
    for (let x = tile.x - radius; x <= tile.x + radius; x += 1) {
      if (tiles[y]?.[x]?.type === "water") {
        return true;
      }
    }
  }

  return false;
}

function isNearAny(coord: Coord, points: Coord[], radius: number) {
  return points.some((point) => coordDistance(coord, point) <= radius);
}

function terrainColorForKey(key: TerrainMaterialKey) {
  switch (key) {
    case "water":
      return new Color4(0.12, 0.46, 0.72, 1);
    case "sand":
      return new Color4(0.76, 0.66, 0.38, 1);
    case "dirt":
      return new Color4(0.54, 0.45, 0.27, 1);
    case "forest":
      return new Color4(0.18, 0.43, 0.16, 1);
    case "rock":
      return new Color4(0.47, 0.5, 0.45, 1);
    case "snow":
      return new Color4(0.9, 0.94, 0.88, 1);
    case "grassLow":
      return new Color4(0.45, 0.68, 0.28, 1);
    case "grassAlt":
      return new Color4(0.36, 0.69, 0.29, 1);
    case "grass":
    default:
      return new Color4(0.28, 0.62, 0.24, 1);
  }
}

function terrainCornerColor(
  state: Pick<GameState, "tiles" | "cities" | "industries" | "depots" | "stops">,
  cornerX: number,
  cornerY: number,
) {
  const candidates = [
    state.tiles[cornerY - 1]?.[cornerX - 1],
    state.tiles[cornerY - 1]?.[cornerX],
    state.tiles[cornerY]?.[cornerX - 1],
    state.tiles[cornerY]?.[cornerX],
  ].filter((tile): tile is Tile => Boolean(tile));

  if (candidates.length === 0) {
    return terrainColorForKey("grass");
  }

  const color = candidates.reduce(
    (total, tile) => {
      const sample = terrainColorForKey(terrainMaterialKey(state, tile));
      total.r += sample.r;
      total.g += sample.g;
      total.b += sample.b;
      total.a += sample.a;
      return total;
    },
    new Color4(0, 0, 0, 0),
  );

  const scale = 1 / candidates.length;
  return new Color4(color.r * scale, color.g * scale, color.b * scale, color.a * scale);
}

function terrainMaterialKey(
  state: Pick<GameState, "tiles" | "cities" | "industries" | "depots" | "stops">,
  tile: Tile,
): TerrainMaterialKey {
  if (tile.type === "water") {
    return "sand";
  }

  const cityLikePoints: Coord[] = [
    ...state.cities,
    ...state.depots,
    ...state.stops,
  ];
  if (isNearAny(tile, cityLikePoints, 3.6)) {
    return "dirt";
  }

  if (tile.height <= WATER_LEVEL + 1 || hasWaterNearby(state.tiles, tile, 2)) {
    return "sand";
  }

  if (tile.height >= WATER_LEVEL + 30) {
    return "snow";
  }

  if (tile.height >= WATER_LEVEL + 20) {
    return "rock";
  }

  if (tile.height >= WATER_LEVEL + 12) {
    return "dirt";
  }

  const forestCamps = state.industries.filter((industry) => industry.type === "forest-camp");
  if (tile.height >= WATER_LEVEL + 5 && isNearAny(tile, forestCamps, 5.2)) {
    return "forest";
  }

  if (tile.height <= WATER_LEVEL + 4) {
    return "grassLow";
  }

  return Math.floor(tile.x + tile.y + tile.height) % 2 === 0 ? "grass" : "grassAlt";
}

function createTerrainGrid(scene: Scene, parent: TransformNode, tiles: Tile[][]) {
  const lines: Vector3[][] = [];
  const gridLift = 0.006;

  for (const row of tiles) {
    for (const tile of row) {
      const topLeft = terrainCornerPosition(tiles, tile.x, tile.y);
      const topRight = terrainCornerPosition(tiles, tile.x + 1, tile.y);
      const bottomRight = terrainCornerPosition(tiles, tile.x + 1, tile.y + 1);
      const bottomLeft = terrainCornerPosition(tiles, tile.x, tile.y + 1);
      [topLeft, topRight, bottomRight, bottomLeft].forEach((point) => {
        point.y += gridLift;
      });
      lines.push([topLeft, topRight, bottomRight, bottomLeft, topLeft]);
    }
  }

  const grid = MeshBuilder.CreateLineSystem("terrain-grid", { lines }, scene);
  grid.color = new Color3(0.04, 0.13, 0.06);
  grid.alpha = 0.42;
  grid.parent = parent;
  grid.isPickable = false;
  optimizeStaticMesh(grid);
}

function syncTerrain(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "tiles" | "cities" | "industries" | "depots" | "stops" | "showGrid">,
  terrainMaterial: ShaderMaterial,
  waterMaterial: StandardMaterial,
) {
  const signature = `${terrainSignature(state)}::grid:${state.showGrid}`;
  if (parent.metadata?.terrainSignature === signature) {
    return;
  }

  const { tiles } = state;
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());
  createTerrainSurfaceMesh(scene, parent, "tile-terrain", state, terrainMaterial);
  createWaterSurfaceMesh(scene, parent, tiles, waterMaterial);
  if (state.showGrid) {
    createTerrainGrid(scene, parent, tiles);
  }
  parent.metadata = { terrainSignature: signature };
}

function createRoadSegment(
  scene: Scene,
  parent: TransformNode,
  name: string,
  from: Coord,
  to: Coord,
  width: number,
  height: number,
  elevation: number,
  material: StandardMaterial,
  metadataTile: Coord,
  tiles?: Tile[][],
) {
  const start = roadWorldPosition(from, elevation, tiles);
  const end = roadWorldPosition(to, elevation, tiles);
  const delta = end.subtract(start);
  const length = Math.max(0.01, Math.sqrt(delta.x * delta.x + delta.z * delta.z));
  const piece = MeshBuilder.CreateBox(name, { width, depth: length, height }, scene);
  piece.position = Vector3.Center(start, end);
  piece.rotation.y = Math.atan2(delta.x, delta.z);
  piece.material = material;
  piece.parent = parent;
  piece.metadata = { tile: { x: metadataTile.x, y: metadataTile.y } };
  return optimizePickableMesh(piece);
}

function createRoadWorldSegment(
  scene: Scene,
  parent: TransformNode,
  name: string,
  start: Vector3,
  end: Vector3,
  width: number,
  height: number,
  material: StandardMaterial,
  metadataTile: Coord,
  roadAlignmentId?: string,
) {
  const delta = end.subtract(start);
  const length = Math.max(0.01, Math.sqrt(delta.x * delta.x + delta.z * delta.z));
  const piece = MeshBuilder.CreateBox(name, { width, depth: length, height }, scene);
  piece.position = Vector3.Center(start, end);
  piece.rotation.y = Math.atan2(delta.x, delta.z);
  piece.material = material;
  piece.parent = parent;
  piece.metadata = { tile: { x: metadataTile.x, y: metadataTile.y }, roadAlignmentId };
  return optimizePickableMesh(piece);
}

function createSweptRoadMesh(
  scene: Scene,
  parent: TransformNode,
  name: string,
  path: Vector3[],
  width: number,
  material: StandardMaterial,
  metadataTile: Coord,
  roadAlignmentId?: string,
) {
  if (path.length < 2) {
    return null;
  }

  const positions: number[] = [];
  const indices: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  let distance = 0;

  for (let index = 0; index < path.length; index += 1) {
    const previous = path[Math.max(0, index - 1)];
    const current = path[index];
    const next = path[Math.min(path.length - 1, index + 1)];

    if (index > 0) {
      distance += Vector3.Distance(path[index - 1], current);
    }

    const tangent = next.subtract(previous).normalize();
    const normal = new Vector3(-tangent.z, 0, tangent.x).normalize();
    const left = current.add(normal.scale(width / 2));
    const right = current.subtract(normal.scale(width / 2));

    positions.push(left.x, left.y, left.z, right.x, right.y, right.z);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, distance, 1, distance);

    if (index > 0) {
      const base = index * 2;
      indices.push(base - 2, base - 1, base, base, base - 1, base + 1);
    }
  }

  const mesh = new Mesh(name, scene);
  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.uvs = uvs;
  vertexData.applyToMesh(mesh);
  mesh.material = material;
  mesh.parent = parent;
  mesh.metadata = { tile: { x: metadataTile.x, y: metadataTile.y }, roadAlignmentId };
  return optimizePickableMesh(mesh);
}

function turnAmount(before: Vector3 | undefined, current: Vector3, after: Vector3 | undefined) {
  if (!before || !after) {
    return 0;
  }

  const incoming = current.subtract(before);
  const outgoing = after.subtract(current);
  const incomingLength = incoming.length();
  const outgoingLength = outgoing.length();

  if (incomingLength < 0.001 || outgoingLength < 0.001) {
    return 0;
  }

  return 1 - Math.abs(Vector3.Dot(incoming.normalize(), outgoing.normalize()));
}

function createRoadMarkingSegment(
  scene: Scene,
  parent: TransformNode,
  name: string,
  path: Vector3[],
  material: StandardMaterial,
  metadataTile: Coord,
  roadAlignmentId?: string,
) {
  if (path.length < 2) {
    return;
  }

  const stripe = createSweptRoadMesh(scene, parent, name, path, ROAD_STRIPE_WIDTH, material, metadataTile, roadAlignmentId);
  if (stripe) {
    stripe.isPickable = false;
    optimizeStaticMesh(stripe);
  }
}

function isNearJunction(point: Vector3, junctions: Vector3[]) {
  return junctions.some((junction) => Vector3.DistanceSquared(point, junction) < ROAD_JUNCTION_MARKING_CLEARANCE ** 2);
}

function pathDistanceTable(path: Vector3[]) {
  const distances = [0];
  for (let index = 1; index < path.length; index += 1) {
    distances[index] = distances[index - 1] + Vector3.Distance(path[index - 1], path[index]);
  }
  return distances;
}

function sampleWorldPathAtDistance(path: Vector3[], distances: number[], distance: number) {
  const total = distances.at(-1) ?? 0;
  const clamped = Math.max(0, Math.min(total, distance));

  for (let index = 1; index < path.length; index += 1) {
    if (distances[index] < clamped) {
      continue;
    }

    const segmentStart = distances[index - 1];
    const segmentLength = distances[index] - segmentStart;
    const t = segmentLength > 0.0001 ? (clamped - segmentStart) / segmentLength : 0;
    return Vector3.Lerp(path[index - 1], path[index], t);
  }

  return path[path.length - 1];
}

function createRoadMarkings(
  scene: Scene,
  parent: TransformNode,
  name: string,
  path: Vector3[],
  material: StandardMaterial,
  metadataTile: Coord,
  junctions: Vector3[],
  roadAlignmentId?: string,
) {
  if (path.length < 2) {
    return;
  }

  const distances = pathDistanceTable(path);
  const totalLength = distances.at(-1) ?? 0;
  if (!Number.isFinite(totalLength) || totalLength <= 0.01) {
    return;
  }

  const stride = ROAD_DASH_LENGTH + ROAD_DASH_GAP;
  const maxMarks = Math.min(256, Math.ceil(totalLength / Math.max(0.01, stride)) + 1);

  for (let markIndex = 0; markIndex < maxMarks; markIndex += 1) {
    const startDistance = 0.12 + markIndex * stride;
    if (startDistance >= totalLength) {
      break;
    }

    const endDistance = Math.min(startDistance + ROAD_DASH_LENGTH, totalLength);
    if (endDistance - startDistance < 0.04) {
      continue;
    }

    const dashStartPoint = sampleWorldPathAtDistance(path, distances, startDistance);
    const dashEndPoint = sampleWorldPathAtDistance(path, distances, endDistance);
    const midpoint = Vector3.Center(dashStartPoint, dashEndPoint);

    if (isNearJunction(midpoint, junctions)) {
      continue;
    }

    createRoadMarkingSegment(
      scene,
      parent,
      `${name}-dash-${markIndex}`,
      [dashStartPoint, dashEndPoint],
      material,
      metadataTile,
      roadAlignmentId,
    );
  }
}

function createRoadDisc(
  scene: Scene,
  parent: TransformNode,
  name: string,
  tile: Coord,
  diameter: number,
  material: StandardMaterial,
  elevation = 0.09,
  tiles?: Tile[][],
) {
  const disc = MeshBuilder.CreateCylinder(name, { diameter, height: 0.05, tessellation: 24 }, scene);
  disc.position = roadWorldPosition(tile, elevation, tiles);
  disc.material = material;
  disc.parent = parent;
  disc.metadata = { tile: { x: tile.x, y: tile.y } };
  return optimizePickableMesh(disc);
}

function roadIntersectionCoords(alignments: RoadAlignment[]) {
  const idsByTile = new Map<string, Set<string>>();
  const visitsByTile = new Map<string, number>();
  const coordByKey = new Map<string, Coord>();

  for (const alignment of alignments) {
    const seenInAlignment = new Set<string>();
    for (const point of alignment.path) {
      const key = `${point.x},${point.y}`;
      visitsByTile.set(key, (visitsByTile.get(key) ?? 0) + 1);
      coordByKey.set(key, point);
      if (seenInAlignment.has(key)) {
        continue;
      }

      seenInAlignment.add(key);
      idsByTile.set(key, (idsByTile.get(key) ?? new Set()).add(alignment.id));
    }
  }

  return [...coordByKey.entries()]
    .filter(([key]) => (idsByTile.get(key)?.size ?? 0) > 1 || (visitsByTile.get(key) ?? 0) > 1)
    .map(([key]) => coordByKey.get(key))
    .filter((coord): coord is Coord => Boolean(coord));
}

function syncRoads(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "tiles" | "roadAlignments">,
  roadMaterial: StandardMaterial,
  stripeMaterial: StandardMaterial,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());
  const tiles = state.tiles;
  const intersections = roadIntersectionCoords(state.roadAlignments);
  const junctionWorldPoints = intersections.map((coord) => roadWorldPosition(coord, 0.15, tiles));

  for (const alignment of state.roadAlignments) {
    syncRoadAlignment(scene, parent, alignment, roadMaterial, stripeMaterial, junctionWorldPoints, tiles);
  }
}

function syncRoadAlignment(
  scene: Scene,
  parent: TransformNode,
  alignment: RoadAlignment,
  roadMaterial: StandardMaterial,
  stripeMaterial: StandardMaterial,
  junctionWorldPoints: Vector3[],
  tiles: Tile[][],
) {
  const metadataTile = alignment.path[0] ?? alignment.controlPoints[0];

  if (!metadataTile) {
    return;
  }

  if (alignment.controlPoints.length <= 1) {
    return;
  }

  const roadPath = createControlWorldRoadPath(alignment.controlPoints, ROAD_SURFACE_ELEVATION, alignment.curveRadii, tiles, alignment.path);

  createSweptRoadMesh(scene, parent, `road-align-${alignment.id}`, roadPath, ROAD_WIDTH, roadMaterial, metadataTile, alignment.id);
  const pickMesh = createSweptRoadMesh(
    scene,
	    parent,
	    `road-align-pick-${alignment.id}`,
	    createControlWorldRoadPath(alignment.controlPoints, ROAD_PICK_ELEVATION, alignment.curveRadii, tiles, alignment.path),
    ROAD_WIDTH * 1.55,
    roadMaterial,
    metadataTile,
    alignment.id,
  );
  if (pickMesh) {
    pickMesh.visibility = 0;
  }
  createRoadMarkings(
    scene,
	    parent,
	    `road-align-stripe-${alignment.id}`,
	    createControlWorldRoadPath(alignment.controlPoints, ROAD_STRIPE_ELEVATION, alignment.curveRadii, tiles, alignment.path),
    stripeMaterial,
    metadataTile,
    junctionWorldPoints,
    alignment.id,
  );
}

interface RoadFacingPose {
  origin: Vector3;
  rotationY: number;
  right: Vector3;
  forward: Vector3;
}

function closestRoadPose(coord: Coord, tiles: Tile[][], roadAlignments: RoadAlignment[], minDistance: number, elevation: number): RoadFacingPose {
  const target = worldPositionOnTerrain(coord, tiles, elevation);
  let best:
    | {
        distance: number;
        closest: Vector3;
        tangent: Vector3;
      }
    | null = null;

  for (const alignment of roadAlignments) {
    const path = createControlWorldRoadPath(alignment.controlPoints, ROAD_SURFACE_ELEVATION, alignment.curveRadii, tiles, alignment.path);
    for (let index = 1; index < path.length; index += 1) {
      const start = path[index - 1];
      const end = path[index];
      const segment = new Vector3(end.x - start.x, 0, end.z - start.z);
      const lengthSquared = segment.lengthSquared();
      if (lengthSquared < 0.0001) {
        continue;
      }

      const toTarget = new Vector3(target.x - start.x, 0, target.z - start.z);
      const t = Math.max(0, Math.min(1, Vector3.Dot(toTarget, segment) / lengthSquared));
      const closest = new Vector3(start.x + segment.x * t, start.y + (end.y - start.y) * t, start.z + segment.z * t);
      const distance = Math.hypot(target.x - closest.x, target.z - closest.z);

      if (!best || distance < best.distance) {
        best = { distance, closest, tangent: segment.normalize() };
      }
    }
  }

  if (!best) {
    return {
      origin: target,
      rotationY: 0,
      right: new Vector3(1, 0, 0),
      forward: new Vector3(0, 0, 1),
    };
  }

  let rotationY = Math.atan2(best.tangent.x, best.tangent.z);
  let right = new Vector3(Math.cos(rotationY), 0, -Math.sin(rotationY)).normalize();
  const away = new Vector3(target.x - best.closest.x, 0, target.z - best.closest.z);
  const awayDirection = away.lengthSquared() > 0.0001 ? away.normalize() : right;

  if (Vector3.Dot(awayDirection, right) < 0) {
    rotationY += Math.PI;
    right = right.scale(-1);
  }

  const forward = new Vector3(Math.sin(rotationY), 0, Math.cos(rotationY)).normalize();
  const shift = Math.max(0, minDistance - best.distance);
  const origin = target.add(awayDirection.scale(shift));
  origin.y = best.closest.y - ROAD_SURFACE_ELEVATION + elevation;

  return {
    origin,
    rotationY,
    right,
    forward,
  };
}

function roadFacingPosition(pose: RoadFacingPose, localX: number, localZ: number, localY = 0) {
  return pose.origin
    .add(pose.right.scale(localX * TILE_SIZE))
    .add(pose.forward.scale(localZ * TILE_SIZE))
    .add(new Vector3(0, localY, 0));
}

function stopRoadPose(stop: { side?: 1 | -1 } & Coord, tiles: Tile[][], roadAlignments: RoadAlignment[], elevation: number) {
  const pose = closestRoadPose(stop, tiles, roadAlignments, STOP_ROAD_EDGE_OFFSET, elevation);
  if ((stop.side ?? 1) === 1) {
    return pose;
  }

  return {
    origin: pose.origin.subtract(pose.right.scale(STOP_ROAD_EDGE_OFFSET * 2)),
    rotationY: pose.rotationY + Math.PI,
    right: pose.right.scale(-1),
    forward: pose.forward.scale(-1),
  };
}

interface StopMaterials {
  accent: StandardMaterial;
  selected: StandardMaterial;
  road: StandardMaterial;
  platform: StandardMaterial;
  roof: StandardMaterial;
  wood: StandardMaterial;
  frame: StandardMaterial;
  panel: StandardMaterial;
}

function createStopPart(
  scene: Scene,
  root: TransformNode,
  name: string,
  size: { width: number; depth: number; height: number },
  local: { x: number; y: number; z: number },
  material: StandardMaterial,
  metadata: object,
) {
  const mesh = MeshBuilder.CreateBox(name, size, scene);
  mesh.position = new Vector3(local.x * TILE_SIZE, local.y, local.z * TILE_SIZE);
  mesh.material = material;
  mesh.parent = root;
  mesh.metadata = metadata;
  optimizePickableMesh(mesh);
  return mesh;
}

function syncStops(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "stops" | "routes" | "routeDraftStopIds" | "selectedRouteId" | "tiles" | "roadAlignments">,
  materials: StopMaterials,
) {
  parent.getChildren().forEach((node) => node.dispose());
  const selectedRoute = state.selectedRouteId ? state.routes.find((route) => route.id === state.selectedRouteId) : null;
  const selectedRouteStopIds = new Set(selectedRoute?.stopIds ?? []);

  for (const stop of state.stops) {
    const pose = stopRoadPose(stop, state.tiles, state.roadAlignments, 0.042);
    const metadata = { tile: { x: stop.x, y: stop.y }, stopId: stop.id };
    const root = new TransformNode(`stop-root-${stop.id}`, scene);
    root.position = pose.origin;
    root.rotation.y = pose.rotationY;
    root.scaling = new Vector3(VISUAL_SCALE.stop, VISUAL_SCALE.stop, VISUAL_SCALE.stop);
    root.parent = parent;

    const access = MeshBuilder.CreateBox(
      `stop-access-${stop.id}`,
      { width: 0.46, depth: 0.22, height: 0.014 },
      scene,
    );
    access.position = roadFacingPosition(pose, -0.24, 0, 0.005);
    access.rotation.y = pose.rotationY;
    access.material = materials.road;
    access.parent = parent;
    access.metadata = metadata;
    optimizePickableMesh(access);

    createStopPart(
      scene,
	      root,
	      `stop-${stop.id}`,
	      { width: 0.22, depth: 0.42, height: 0.026 },
	      { x: 0.015, y: -0.014, z: 0 },
	      state.routeDraftStopIds.includes(stop.id) || selectedRouteStopIds.has(stop.id) ? materials.selected : materials.road,
	      metadata,
	    );

    createStopPart(
      scene,
      root,
      `stop-roof-${stop.id}`,
      { width: 0.28, depth: 0.46, height: 0.032 },
      { x: 0.02, y: 0.36, z: 0.01 },
      materials.roof,
      metadata,
    );

    for (const xOffset of [-0.075, 0.095]) {
      for (const zOffset of [-0.17, 0.17]) {
        createStopPart(
          scene,
          root,
          `stop-post-${stop.id}-${xOffset}-${zOffset}`,
          { width: 0.016, depth: 0.016, height: 0.3 },
          { x: xOffset, y: 0.18, z: zOffset },
          materials.frame,
          metadata,
        );
      }
    }

    for (const zOffset of [-0.145, 0.145]) {
      createStopPart(
        scene,
        root,
        `stop-panel-${stop.id}-${zOffset}`,
        { width: 0.105, depth: 0.014, height: 0.155 },
        { x: 0.092, y: 0.18, z: zOffset },
        materials.panel,
        metadata,
      );

      createStopPart(
        scene,
        root,
        `stop-panel-trim-${stop.id}-${zOffset}`,
        { width: 0.008, depth: 0.016, height: 0.085 },
        { x: 0.042, y: 0.19, z: zOffset },
        materials.accent,
        metadata,
      );
    }

    createStopPart(
      scene,
      root,
      `stop-bench-seat-${stop.id}`,
      { width: 0.052, depth: 0.24, height: 0.018 },
      { x: 0.055, y: 0.08, z: 0 },
      materials.wood,
      metadata,
    );

    createStopPart(
      scene,
      root,
      `stop-bench-back-${stop.id}`,
      { width: 0.014, depth: 0.24, height: 0.052 },
      { x: 0.11, y: 0.118, z: 0 },
      materials.wood,
      metadata,
    );

    for (const zOffset of [-0.085, 0.085]) {
      createStopPart(
        scene,
        root,
        `stop-bench-leg-${stop.id}-${zOffset}`,
        { width: 0.012, depth: 0.016, height: 0.045 },
        { x: 0.055, y: 0.048, z: zOffset },
        materials.frame,
        metadata,
      );
    }
  }
}

function syncDepots(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "depots" | "tiles" | "roadAlignments">,
  depotMaterial: StandardMaterial,
  roofMaterial: StandardMaterial,
  stripeMaterial: StandardMaterial,
  roadMaterial: StandardMaterial,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());

  for (const depot of state.depots) {
    const center = { x: depot.x + 0.5, y: depot.y + 0.5 };
    const pose = closestRoadPose(center, state.tiles, state.roadAlignments, 0.98, 0.045);
    const foundation = MeshBuilder.CreateBox(`depot-foundation-${depot.id}`, { width: 1.86, depth: 1.86, height: 0.18 }, scene);
    foundation.position = roadFacingPosition(pose, 0, 0, -0.09);
    foundation.rotation.y = pose.rotationY;
    foundation.material = roofMaterial;
    foundation.parent = parent;
    foundation.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
    optimizePickableMesh(foundation);

    const base = MeshBuilder.CreateBox(`depot-base-${depot.id}`, { width: 1.82, depth: 1.82, height: 0.08 }, scene);
    base.position = pose.origin;
    base.rotation.y = pose.rotationY;
    base.material = depotMaterial;
    base.parent = parent;
    base.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
    optimizePickableMesh(base);

    const driveway = MeshBuilder.CreateBox(`depot-access-${depot.id}`, { width: 0.74, depth: 1.18, height: 0.045 }, scene);
    driveway.position = roadFacingPosition(pose, -0.58, 0.42, 0.018);
    driveway.rotation.y = pose.rotationY;
    driveway.material = roadMaterial;
    driveway.parent = parent;
    driveway.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
    optimizePickableMesh(driveway);

    const hall = MeshBuilder.CreateBox(`depot-hall-${depot.id}`, { width: 1.42, depth: 0.88, height: 0.42 }, scene);
    hall.position = roadFacingPosition(pose, 0, -0.16, 0.25);
    hall.rotation.y = pose.rotationY;
    hall.material = depotMaterial;
    hall.parent = parent;
    hall.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
    optimizePickableMesh(hall);

    const roof = MeshBuilder.CreateBox(`depot-roof-${depot.id}`, { width: 1.58, depth: 1, height: 0.08 }, scene);
    roof.position = roadFacingPosition(pose, 0, -0.16, 0.5);
    roof.rotation.y = pose.rotationY;
    roof.material = roofMaterial;
    roof.parent = parent;
    roof.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
    optimizePickableMesh(roof);

    for (const xOffset of [-0.34, 0.34]) {
      const bay = MeshBuilder.CreateBox(`depot-bay-${depot.id}-${xOffset}`, { width: 0.22, depth: 1.12, height: 0.026 }, scene);
      bay.position = roadFacingPosition(pose, xOffset, 0.42, 0.06);
      bay.rotation.y = pose.rotationY;
      bay.material = stripeMaterial;
      bay.parent = parent;
      bay.metadata = { tile: { x: depot.x, y: depot.y }, depotId: depot.id };
      optimizePickableMesh(bay);
    }
  }
}

function createContactShadow(
  scene: Scene,
  parent: TransformNode,
  name: string,
  position: Vector3,
  scaleX: number,
  scaleZ: number,
  rotationY: number,
  material: StandardMaterial,
) {
  const shadow = MeshBuilder.CreateDisc(name, { radius: 0.5, tessellation: 24 }, scene);
  shadow.position = position;
  shadow.rotation.x = Math.PI / 2;
  shadow.rotation.y = rotationY;
  shadow.scaling = new Vector3(scaleX, scaleZ, 1);
  shadow.material = material;
  shadow.parent = parent;
  shadow.isPickable = false;
  shadow.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;
  return shadow;
}

function upsertContactShadow(
  scene: Scene,
  parent: TransformNode,
  name: string,
  position: Vector3,
  scaleX: number,
  scaleZ: number,
  rotationY: number,
  material: StandardMaterial,
) {
  const existing = scene.getMeshByName(name);
  if (existing) {
    existing.unfreezeWorldMatrix();
    existing.position.copyFrom(position);
    existing.rotation.x = Math.PI / 2;
    existing.rotation.y = rotationY;
    existing.scaling.set(scaleX, scaleZ, 1);
    existing.isVisible = true;
    return existing;
  }

  return createContactShadow(scene, parent, name, position, scaleX, scaleZ, rotationY, material);
}

function orientedShadowPosition(origin: Vector3, rotationY: number, lateral: number, forward: number) {
  const right = new Vector3(Math.cos(rotationY), 0, -Math.sin(rotationY));
  const front = new Vector3(Math.sin(rotationY), 0, Math.cos(rotationY));
  return origin.add(right.scale(lateral)).add(front.scale(forward));
}

function syncContactShadows(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "showShadows" | "tiles" | "roadAlignments" | "routes" | "buses" | "depots" | "stops" | "cities" | "industries">,
  material: StandardMaterial,
) {
  if (!state.showShadows) {
    parent.getChildMeshes().forEach((mesh) => mesh.dispose());
    return;
  }

  const activeShadowNames = new Set<string>();
  const addShadow = (name: string, position: Vector3, scaleX: number, scaleZ: number, rotationY = 0) => {
    activeShadowNames.add(name);
    upsertContactShadow(scene, parent, name, position, scaleX, scaleZ, rotationY, material);
  };

  state.buses.forEach((bus) => {
    const shadowPose = busContactShadowPose(state as GameState, bus.id);
    if (shadowPose) {
      addShadow(`shadow-bus-${bus.id}-body`, shadowPose.position, 0.24, 0.62, shadowPose.rotationY);
      for (const lateral of [-0.13, 0.13]) {
        for (const forward of [-0.24, 0.24]) {
          addShadow(
            `shadow-bus-${bus.id}-wheel-${lateral}-${forward}`,
            orientedShadowPosition(shadowPose.position, shadowPose.rotationY, lateral, forward),
            0.075,
            0.14,
            shadowPose.rotationY,
          );
        }
      }
    }
  });

  state.stops.forEach((stop) => {
    const pose = stopRoadPose(stop, state.tiles, state.roadAlignments, 0.016);
    addShadow(`shadow-stop-${stop.id}`, pose.origin, 0.58, 0.42);
  });

  state.depots.forEach((depot) => {
    addShadow(`shadow-depot-${depot.id}`, worldPositionOnTerrain({ x: depot.x + 0.5, y: depot.y + 0.5 }, state.tiles, 0.016), 1.9, 1.9);
  });

  state.cities.forEach((city) => {
    if (city.discovered) {
      addShadow(`shadow-city-${city.id}`, worldPositionOnTerrain(city, state.tiles, 0.014), 1.15, 0.95);
    }
  });

  state.industries.forEach((industry) => {
    if (industry.discovered) {
      addShadow(`shadow-industry-${industry.id}`, worldPositionOnTerrain(industry, state.tiles, 0.014), 1.05, 0.92);
    }
  });

  parent.getChildMeshes().forEach((mesh) => {
    if (!activeShadowNames.has(mesh.name)) {
      mesh.dispose();
    }
  });
}

function syncBusContactShadows(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "showShadows" | "tiles" | "roadAlignments" | "routes" | "buses">,
  material: StandardMaterial,
) {
  if (!state.showShadows) {
    return;
  }

  const activeBusShadowNames = new Set<string>();
  const addShadow = (name: string, position: Vector3, scaleX: number, scaleZ: number, rotationY = 0) => {
    activeBusShadowNames.add(name);
    upsertContactShadow(scene, parent, name, position, scaleX, scaleZ, rotationY, material);
  };

  state.buses.forEach((bus) => {
    const shadowPose = busContactShadowPose(state as GameState, bus.id);
    if (!shadowPose) {
      return;
    }

    addShadow(`shadow-bus-${bus.id}-body`, shadowPose.position, 0.24, 0.62, shadowPose.rotationY);
    for (const lateral of [-0.13, 0.13]) {
      for (const forward of [-0.24, 0.24]) {
        addShadow(
          `shadow-bus-${bus.id}-wheel-${lateral}-${forward}`,
          orientedShadowPosition(shadowPose.position, shadowPose.rotationY, lateral, forward),
          0.075,
          0.14,
          shadowPose.rotationY,
        );
      }
    }
  });

  parent.getChildMeshes().forEach((mesh) => {
    if (mesh.name.startsWith("shadow-bus-") && !activeBusShadowNames.has(mesh.name)) {
      mesh.dispose();
    }
  });
}

function createCityBlock(
  scene: Scene,
  parent: TransformNode,
  city: City,
  tiles: Tile[][],
  material: StandardMaterial,
  roofMaterial: StandardMaterial,
) {
  const citySeed = city.id.split("").reduce((total, char) => total + char.charCodeAt(0), city.population);
  const base = MeshBuilder.CreateBox(`city-base-${city.id}`, { width: 1.08, depth: 0.9, height: 0.07 }, scene);
  base.position = worldPositionOnTerrain(city, tiles, 0.12);
  base.material = material;
  base.parent = parent;
  base.metadata = { tile: { x: city.x, y: city.y } };
  optimizePickableMesh(base);

  const hall = MeshBuilder.CreateBox(`city-hall-${city.id}`, { width: 0.52, depth: 0.44, height: 0.34 }, scene);
  hall.position = worldPositionOnTerrain(city, tiles, 0.33);
  hall.material = material;
  hall.parent = parent;
  hall.metadata = { tile: { x: city.x, y: city.y } };
  optimizePickableMesh(hall);

  const roof = MeshBuilder.CreateBox(`city-roof-${city.id}`, { width: 0.64, depth: 0.56, height: 0.08 }, scene);
  roof.position = worldPositionOnTerrain(city, tiles, 0.55);
  roof.material = roofMaterial;
  roof.parent = parent;
  roof.metadata = { tile: { x: city.x, y: city.y } };
  optimizePickableMesh(roof);

  const houseOffsets = [
    { x: -0.58, y: -0.32 },
    { x: 0.56, y: -0.26 },
    { x: -0.46, y: 0.48 },
    { x: 0.44, y: 0.42 },
    { x: 0.06, y: -0.62 },
  ];
  const houseCount = Math.min(houseOffsets.length, 2 + Math.floor(city.population / 28));

  for (let index = 0; index < houseCount; index += 1) {
    const offset = houseOffsets[(index + citySeed) % houseOffsets.length];
    const houseHeight = 0.2 + ((citySeed + index * 7) % 4) * 0.035;
    const width = 0.26 + ((citySeed + index * 3) % 3) * 0.035;
    const depth = 0.25 + ((citySeed + index * 5) % 3) * 0.035;
    const houseCoord = { x: city.x + offset.x, y: city.y + offset.y };
    const house = MeshBuilder.CreateBox(`city-house-${city.id}-${index}`, { width, depth, height: houseHeight }, scene);
    house.position = worldPositionOnTerrain(houseCoord, tiles, 0.13 + houseHeight / 2);
    house.rotation.y = (((citySeed + index) % 3) - 1) * 0.12;
    house.material = material;
    house.parent = parent;
    house.metadata = { tile: { x: city.x, y: city.y } };
    optimizePickableMesh(house);

    const houseRoof = MeshBuilder.CreateBox(`city-house-roof-${city.id}-${index}`, { width: width + 0.1, depth: depth + 0.1, height: 0.07 }, scene);
    houseRoof.position = worldPositionOnTerrain(houseCoord, tiles, 0.16 + houseHeight);
    houseRoof.rotation.y = house.rotation.y;
    houseRoof.material = roofMaterial;
    houseRoof.parent = parent;
    houseRoof.metadata = { tile: { x: city.x, y: city.y } };
    optimizePickableMesh(houseRoof);
  }
}

function createIndustryMarker(
  scene: Scene,
  parent: TransformNode,
  industry: Industry,
  tiles: Tile[][],
  baseMaterial: StandardMaterial,
  accentMaterial: StandardMaterial,
  roofMaterial: StandardMaterial,
) {
  const base = MeshBuilder.CreateBox(`industry-base-${industry.id}`, { width: 0.98, depth: 0.9, height: 0.08 }, scene);
  base.position = worldPositionOnTerrain(industry, tiles, 0.12);
  base.material = baseMaterial;
  base.parent = parent;
  base.metadata = { tile: { x: industry.x, y: industry.y } };
  optimizePickableMesh(base);

  if (industry.type === "forest-camp") {
    for (const offset of [-0.22, 0, 0.22]) {
      const log = MeshBuilder.CreateBox(`industry-log-${industry.id}-${offset}`, { width: 0.12, depth: 0.62, height: 0.12 }, scene);
      log.position = worldPositionOnTerrain({ x: industry.x + offset, y: industry.y }, tiles, 0.24);
      log.rotation.y = Math.PI / 2;
      log.material = roofMaterial;
      log.parent = parent;
      log.metadata = { tile: { x: industry.x, y: industry.y } };
      optimizePickableMesh(log);
    }
    return;
  }

  if (industry.type === "fishery") {
    const dock = MeshBuilder.CreateBox(`industry-dock-${industry.id}`, { width: 0.24, depth: 0.92, height: 0.08 }, scene);
    dock.position = worldPositionOnTerrain({ x: industry.x + 0.22, y: industry.y }, tiles, 0.22);
    dock.material = roofMaterial;
    dock.parent = parent;
    dock.metadata = { tile: { x: industry.x, y: industry.y } };
    optimizePickableMesh(dock);

    const shed = MeshBuilder.CreateBox(`industry-shed-${industry.id}`, { width: 0.34, depth: 0.34, height: 0.26 }, scene);
    shed.position = worldPositionOnTerrain({ x: industry.x - 0.16, y: industry.y - 0.08 }, tiles, 0.34);
    shed.material = accentMaterial;
    shed.parent = parent;
    shed.metadata = { tile: { x: industry.x, y: industry.y } };
    optimizePickableMesh(shed);
    return;
  }

  const workshop = MeshBuilder.CreateBox(`industry-workshop-${industry.id}`, { width: 0.66, depth: 0.56, height: 0.34 }, scene);
  workshop.position = worldPositionOnTerrain(industry, tiles, 0.34);
  workshop.material = accentMaterial;
  workshop.parent = parent;
  workshop.metadata = { tile: { x: industry.x, y: industry.y } };
  optimizePickableMesh(workshop);

  const roof = MeshBuilder.CreateBox(`industry-roof-${industry.id}`, { width: 0.74, depth: 0.64, height: 0.08 }, scene);
  roof.position = worldPositionOnTerrain(industry, tiles, 0.55);
  roof.material = roofMaterial;
  roof.parent = parent;
  roof.metadata = { tile: { x: industry.x, y: industry.y } };
  optimizePickableMesh(roof);
}

function syncPlaces(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "cities" | "industries" | "tiles">,
  cityMaterial: StandardMaterial,
  cityRoofMaterial: StandardMaterial,
  industryMaterial: StandardMaterial,
  industryAccentMaterial: StandardMaterial,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());

  for (const city of state.cities) {
    if (city.discovered) {
      createCityBlock(scene, parent, city, state.tiles, cityMaterial, cityRoofMaterial);
    }
  }

  for (const industry of state.industries) {
    if (industry.discovered) {
      createIndustryMarker(scene, parent, industry, state.tiles, industryMaterial, industryAccentMaterial, cityRoofMaterial);
    }
  }
}

function syncRoutes(
  scene: Scene,
  parent: TransformNode,
  state: Pick<
    GameState,
    | "routes"
    | "roadAlignments"
    | "stops"
    | "selectedTile"
	    | "selectedBusId"
	    | "selectedRouteId"
	    | "buses"
	    | "selectedTool"
	    | "routeDraftStopIds"
    | "tiles"
  >,
  routeMaterials: RouteSpeedMaterials,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());
  const selectedTile = state.selectedTile;
  const selectedStop = selectedTile
    ? state.stops.find((stop) => stop.id === state.stops.find((candidate) => candidate.x === selectedTile.x && candidate.y === selectedTile.y)?.id)
    : null;
  const selectedBus = state.selectedBusId ? state.buses.find((bus) => bus.id === state.selectedBusId) : null;
  const visibleRouteIds = new Set<string>();

	  if (selectedBus?.routeId) {
	    visibleRouteIds.add(selectedBus.routeId);
	  }

  if (state.selectedRouteId) {
    visibleRouteIds.add(state.selectedRouteId);
  }

  if (selectedStop) {
    state.routes.forEach((route) => {
      if (route.stopIds.includes(selectedStop.id)) {
        visibleRouteIds.add(route.id);
      }
    });
  }

  if (state.selectedTool === "create-route") {
    state.routes.forEach((route) => {
      if (state.routeDraftStopIds.some((stopId) => route.stopIds.includes(stopId))) {
        visibleRouteIds.add(route.id);
      }
    });
  }

  for (const route of state.routes) {
    if (route.path.length < 2 || !visibleRouteIds.has(route.id)) {
      continue;
    }

    const points = createRouteWorldPath(route.path, state.roadAlignments, 0.105, state.tiles);
	    for (let index = 1; index < points.length; index += 1) {
      const tube = MeshBuilder.CreateTube(
        `line-${route.id}-${index}`,
        { path: [points[index - 1], points[index]], radius: 0.027, tessellation: 8, updatable: false },
        scene,
      );
      tube.material = routeSpeedMaterial(points, index - 1, routeMaterials);
      tube.parent = parent;
      tube.isPickable = false;
	      optimizeStaticMesh(tube);
	    }

    if (state.selectedRouteId === route.id) {
      route.stopIds.forEach((stopId, index) => {
        const stop = state.stops.find((candidate) => candidate.id === stopId);
        if (!stop) {
          return;
        }
        const marker = MeshBuilder.CreateCylinder(
          `route-waypoint-${route.id}-${index}`,
          { diameter: 0.24, height: 0.035, tessellation: 20 },
          scene,
        );
        marker.position = stopRoadPose(stop, state.tiles, state.roadAlignments, 0.24).origin;
        marker.material = index === 0 ? routeMaterials.medium : routeMaterials.fast;
        marker.parent = parent;
        marker.isPickable = false;
        optimizeStaticMesh(marker);
      });
    }
	  }
	}

function syncSelectedBusTrajectory(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "selectedBusId" | "buses" | "routes" | "roadAlignments" | "tiles">,
  material: StandardMaterial,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());

  const trajectory = selectedBusTrajectoryPath(state);
  if (!trajectory || trajectory.path.length < 2) {
    return;
  }

  const points = createRouteWorldPath(trajectory.path, state.roadAlignments, 0.18, state.tiles);
  for (let index = 1; index < points.length; index += 1) {
    const tube = MeshBuilder.CreateTube(
      `bus-trajectory-${trajectory.bus.id}-${index}`,
      { path: [points[index - 1], points[index]], radius: 0.017, tessellation: 8, updatable: false },
      scene,
    );
    tube.material = material;
    tube.parent = parent;
    tube.isPickable = false;
    optimizeStaticMesh(tube);
  }
}
	
function syncRoadPreview(
  scene: Scene,
  parent: TransformNode,
  state: Pick<
    GameState,
    "hoveredTile" | "roadDraftPoints" | "roadAlignments" | "selectedRoadAlignmentId" | "selectedTool" | "tiles"
	  >,
  previewMaterial: StandardMaterial,
  invalidPreviewMaterial: StandardMaterial,
  handleMaterial: StandardMaterial,
  selectedGuideMaterial: StandardMaterial,
  hoveredRoadControl:
    | { roadAlignmentId: string; controlIndex: number }
    | null,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());

  const draftPoints = state.roadDraftPoints;
  const points = state.hoveredTile && draftPoints.length > 0 ? [...draftPoints, state.hoveredTile] : draftPoints;

  if (points.length > 1) {
    const plan = buildRoadPlan(state.tiles, points);
    if (plan && plan.path.length > 1) {
      const earthwork = createRoadEarthworkPlan(state.tiles, plan.path, points);
      const roadPreviewMaterial = earthwork.valid ? previewMaterial : invalidPreviewMaterial;
      const stripePreviewMaterial = earthwork.valid ? handleMaterial : invalidPreviewMaterial;
      const previewPath = createControlWorldPath(points, 0.215, undefined, state.tiles);
      const previewRoad = createSweptRoadMesh(
        scene,
        parent,
        "road-preview-surface",
        previewPath,
        ROAD_WIDTH,
        roadPreviewMaterial,
        points[0],
      );
      if (previewRoad) {
        previewRoad.isPickable = false;
      }
      const stripe = MeshBuilder.CreateTube(
        "road-preview-stripe",
        { path: createControlWorldPath(points, 0.245, undefined, state.tiles), radius: 0.018, tessellation: 8, updatable: false },
        scene,
      );
      stripe.material = stripePreviewMaterial;
      stripe.parent = parent;
      stripe.isPickable = false;
      optimizeStaticMesh(stripe);
    }
  }

  for (const [index, point] of draftPoints.entries()) {
    const handle = MeshBuilder.CreateCylinder(
      `road-preview-handle-${index}`,
      { diameter: 0.26, height: 0.14, tessellation: 20 },
      scene,
    );
    handle.position = worldPositionOnTerrain(point, state.tiles, 0.28);
    handle.material = handleMaterial;
    handle.parent = parent;
    handle.metadata = { tile: point };
    optimizePickableMesh(handle);
  }

  const selectedAlignment =
    state.selectedTool === "select"
      ? state.roadAlignments.find((alignment) => alignment.id === state.selectedRoadAlignmentId)
      : null;
  if (!selectedAlignment) {
    return;
  }

  if (selectedAlignment.controlPoints.length > 1) {
    const tube = MeshBuilder.CreateTube(
      `road-selected-${selectedAlignment.id}`,
      {
        path: createControlWorldPath(selectedAlignment.controlPoints, 0.31, selectedAlignment.curveRadii, state.tiles),
        radius: 0.03,
        tessellation: 8,
        updatable: false,
      },
      scene,
    );
    tube.material = selectedGuideMaterial;
    tube.parent = parent;
    tube.isPickable = false;
    optimizeStaticMesh(tube);
  }

  const handleByNode = new Map<string, { point: Coord; roadAlignmentId: string; controlIndex: number; nodeId?: string }>();

  for (const alignment of state.roadAlignments) {
    const selectedNodeIds = new Set(selectedAlignment.nodeIds ?? []);
    const isSelected = alignment.id === selectedAlignment.id;
    alignment.controlPoints.forEach((point, index) => {
      const nodeId = alignment.nodeIds?.[index];
      if (!isSelected && (!nodeId || !selectedNodeIds.has(nodeId))) {
        return;
      }

      const key = nodeId ?? `${alignment.id}-${index}`;
      if (!handleByNode.has(key)) {
        handleByNode.set(key, { point, roadAlignmentId: alignment.id, controlIndex: index, nodeId });
      }
    });
  }

  for (const [key, handleInfo] of handleByNode.entries()) {
    const handle = MeshBuilder.CreateCylinder(
      `road-control-${key}`,
      { diameter: 0.3, height: 0.16, tessellation: 24 },
      scene,
    );
    handle.position = roadWorldPosition(handleInfo.point, 0.34, state.tiles);
    handle.material = handleMaterial;
    handle.parent = parent;
    handle.metadata = {
      tile: handleInfo.point,
      roadAlignmentId: handleInfo.roadAlignmentId,
      controlIndex: handleInfo.controlIndex,
      roadNodeId: handleInfo.nodeId,
    };
    optimizePickableMesh(handle);
  }

  const radiusControlPoints =
    selectedAlignment.controlPoints.length > 3 &&
    coordDistance(selectedAlignment.controlPoints[0], selectedAlignment.controlPoints[selectedAlignment.controlPoints.length - 1]) < 0.01
      ? selectedAlignment.controlPoints.slice(0, -1)
      : selectedAlignment.controlPoints;

  radiusControlPoints.forEach((point, index) => {
    const handlePoint = curveRadiusHandleCoord(selectedAlignment.controlPoints, index, selectedAlignment.curveRadii);
    const radius = curveRadiusAtControl(selectedAlignment.controlPoints, index, selectedAlignment.curveRadii);
    if (!handlePoint || !radius) {
      return;
    }

    const ring = MeshBuilder.CreateTorus(
      `road-radius-control-${selectedAlignment.id}-${index}`,
      { diameter: curveRadiusRingDiameter(radius), thickness: 0.095, tessellation: 36 },
      scene,
    );
    ring.position = roadWorldPosition(point, 0.405, state.tiles);
    ring.material = previewMaterial;
    ring.parent = parent;
    ring.visibility =
      hoveredRoadControl?.roadAlignmentId === selectedAlignment.id && hoveredRoadControl.controlIndex === index ? 1 : 0.58;
    ring.metadata = {
      tile: point,
      roadAlignmentId: selectedAlignment.id,
      controlIndex: index,
      curveRadiusControlIndex: index,
    };
    optimizePickableMesh(ring);
	  });
	}

function canShowTerrainControls(tile: Tile | undefined) {
  return Boolean(tile && !tile.road && !tile.stopId && !tile.depotId);
}

function isTerrainControlTool(tool: GameState["selectedTool"]) {
  return tool === "terrain";
}

function terrainButtonScreenScale(camera: ArcRotateCamera) {
  return Math.max(0.32, Math.min(2.4, camera.radius / 54));
}

function cameraScreenRight(camera: ArcRotateCamera) {
  const right = camera.getDirection(Vector3.Right());

  if (right.lengthSquared() < 0.001) {
    return new Vector3(1, 0, 0);
  }

  return right.normalize();
}

function cameraScreenUp(camera: ArcRotateCamera) {
  const up = camera.getDirection(Vector3.Up());

  if (up.lengthSquared() < 0.001) {
    return new Vector3(0, 1, 0);
  }

  return up.normalize();
}

function syncTerrainButtonLayout(camera: ArcRotateCamera, parent: TransformNode) {
  const right = cameraScreenRight(camera);
  const up = cameraScreenUp(camera);
  const scale = terrainButtonScreenScale(camera);

  parent.getChildMeshes().forEach((mesh) => {
    const metadata = mesh.metadata as
      | {
          terrainActionButton?: boolean;
          terrainButtonAnchor?: { x: number; y: number; z: number };
          terrainButtonStackIndex?: number;
          terrainPyramidControl?: boolean;
          terrainPyramidAnchor?: { x: number; y: number; z: number };
          terrainPyramidYOffset?: number;
          terrainSliderControl?: boolean;
          terrainSliderAnchor?: { x: number; y: number; z: number };
          terrainSliderStackIndex?: number;
        }
      | undefined;

    if (metadata?.terrainPyramidControl && metadata.terrainPyramidAnchor) {
      const anchor = new Vector3(metadata.terrainPyramidAnchor.x, metadata.terrainPyramidAnchor.y, metadata.terrainPyramidAnchor.z);
      mesh.position = anchor;
      mesh.position.y += metadata.terrainPyramidYOffset ?? 0;
      return;
    }

    if (!metadata?.terrainActionButton || !metadata.terrainButtonAnchor) {
      if (!metadata?.terrainSliderControl || !metadata.terrainSliderAnchor) {
        return;
      }

      const anchor = new Vector3(metadata.terrainSliderAnchor.x, metadata.terrainSliderAnchor.y, metadata.terrainSliderAnchor.z);
      const stackIndex = metadata.terrainSliderStackIndex ?? 0;
      mesh.position = anchor.add(right.scale(3.05 * scale)).add(up.scale(stackIndex * 0.62 * scale));
      mesh.scaling.setAll(scale);
      return;
    }

    const anchor = new Vector3(metadata.terrainButtonAnchor.x, metadata.terrainButtonAnchor.y, metadata.terrainButtonAnchor.z);
    const stackIndex = metadata.terrainButtonStackIndex ?? 0;
    mesh.position = anchor.add(right.scale(1.85 * scale)).add(up.scale(stackIndex * 1.12 * scale));
    mesh.scaling.setAll(scale);
  });
}

function terrainControlFrameFromMesh(mesh: AbstractMesh | null) {
  let current: AbstractMesh | null = mesh;

  while (current) {
    const metadata = current.metadata as { terrainActionButton?: boolean; terrainSliderControl?: boolean } | undefined;
    if (metadata?.terrainActionButton || metadata?.terrainSliderControl) {
      return current;
    }

    current = current.parent instanceof AbstractMesh ? current.parent : null;
  }

  return null;
}

function terrainSliderValueFromPick(frame: AbstractMesh, pickedPoint: Vector3, setting: "brushSize" | "intensity") {
  const inverse = frame.getWorldMatrix().clone().invert();
  const local = Vector3.TransformCoordinates(pickedPoint, inverse);
  const t = Math.max(0, Math.min(1, (local.x + 0.52) / 1.04));
  return setting === "brushSize" ? Math.round(t * 8) : Math.round((1 + t * 23) * 2) / 2;
}

function syncTerrainControls(
  scene: Scene,
  parent: TransformNode,
  state: Pick<
    GameState,
    "selectedTile" | "selectedTool" | "terrainPreviewTiles" | "terrainUndoStack" | "tiles" | "terraformBrushSize" | "terraformIntensity"
  >,
  upMaterial: StandardMaterial,
  downMaterial: StandardMaterial,
  undoMaterial: StandardMaterial,
  glyphMaterial: StandardMaterial,
  buttonFrameMaterial: StandardMaterial,
  sliderTrackMaterial: StandardMaterial,
  sliderKnobMaterial: StandardMaterial,
  brushRingMaterial: StandardMaterial,
) {
  parent.getChildMeshes().forEach((mesh) => mesh.dispose());

  if (!state.selectedTile || !isTerrainControlTool(state.selectedTool)) {
    return;
  }

  const tile = state.tiles[state.selectedTile.y]?.[state.selectedTile.x];
  if (!canShowTerrainControls(tile)) {
    return;
  }

	  const center = worldPositionOnTerrain(state.selectedTile, state.tiles, 0.52);
  const ringRadius = Math.max(0.58, state.terraformBrushSize + 0.55);
  const brushGlow = MeshBuilder.CreateDisc(
    "terrain-brush-glow",
    { radius: ringRadius, tessellation: 96 },
    scene,
  );
  brushGlow.position = worldPositionOnTerrain(state.selectedTile, state.tiles, 0.075);
  brushGlow.rotation.x = Math.PI / 2;
  brushGlow.material = brushRingMaterial;
  brushGlow.parent = parent;
  brushGlow.isPickable = false;
  optimizeStaticMesh(brushGlow);

  const ring = MeshBuilder.CreateTorus(
    "terrain-brush-radius",
    { diameter: ringRadius * 2, thickness: 0.03, tessellation: 96 },
    scene,
  );
  ring.position = worldPositionOnTerrain(state.selectedTile, state.tiles, 0.09);
  ring.material = brushRingMaterial;
  ring.parent = parent;
  ring.isPickable = false;
  optimizeStaticMesh(ring);

	  const controls = [
	    {
	      name: "terrain-up-control",
	      action: "raise" as const,
	      position: center,
	      yOffset: 0.64,
	      options: { diameterTop: 0, diameterBottom: 0.66, height: 0.68, tessellation: 4 },
	      material: upMaterial,
	    },
	    {
	      name: "terrain-down-control",
	      action: "lower" as const,
	      position: center,
	      yOffset: -0.32,
	      options: { diameterTop: 0.66, diameterBottom: 0, height: 0.68, tessellation: 4 },
	      material: downMaterial,
	    },
  ];

  for (const control of controls) {
    const arrow = MeshBuilder.CreateCylinder(control.name, control.options, scene);
    arrow.position = control.position;
    arrow.rotation.y = Math.PI / 4;
    arrow.material = control.material;
	    arrow.parent = parent;
	    arrow.metadata = {
	      tile: { x: state.selectedTile.x, y: state.selectedTile.y },
		      terrainAction: control.action,
		      terrainPyramidControl: true,
		      terrainPyramidAnchor: { x: control.position.x, y: control.position.y, z: control.position.z },
		      terrainPyramidYOffset: control.yOffset,
		    };
	    optimizePickableMesh(arrow);
	  }

  if (!state.terrainPreviewTiles) {
    return;
  }

	  const buttonSize = 1.02;
	  const buttonFaceSize = 0.88;
	  const glyphScale = 1.5;
	  const buttonAnchor = center.add(new Vector3(0, 0.2, 0));
  const sliderAnchor = center.add(new Vector3(0, 0.13, 0));
	  const buttons: Array<{
    name: string;
    action: "apply" | "cancel" | "undo";
    stackIndex: number;
    material: StandardMaterial;
    glyphs: Array<{ width: number; depth: number; rotation: number; offset: Vector3 }>;
  }> = [
    {
      name: "terrain-apply-control",
      action: "apply" as const,
      stackIndex: 1,
      material: upMaterial,
      glyphs: [
        { width: 0.08, depth: 0.34, rotation: -0.72, offset: new Vector3(-0.12, 0.02, -0.01) },
        { width: 0.08, depth: 0.56, rotation: 0.72, offset: new Vector3(0.1, 0.02, -0.01) },
      ],
    },
    {
      name: "terrain-cancel-control",
      action: "cancel" as const,
      stackIndex: -1,
      material: downMaterial,
      glyphs: [
        { width: 0.08, depth: 0.66, rotation: -0.76, offset: new Vector3(0, 0.02, -0.01) },
        { width: 0.08, depth: 0.66, rotation: 0.76, offset: new Vector3(0, 0.02, -0.01) },
      ],
    },
  ];

  if (state.terrainUndoStack.length > 0) {
    buttons.push({
      name: "terrain-undo-control",
      action: "undo" as const,
      stackIndex: 0,
      material: undoMaterial,
      glyphs: [
        { width: 0.08, depth: 0.42, rotation: Math.PI / 2, offset: new Vector3(0.04, 0.02, -0.01) },
        { width: 0.08, depth: 0.24, rotation: -0.78, offset: new Vector3(-0.16, 0.1, -0.01) },
        { width: 0.08, depth: 0.24, rotation: 0.78, offset: new Vector3(-0.16, -0.06, -0.01) },
      ],
    });
  }

  for (const button of buttons) {
    const actionMetadata = {
      tile: { x: state.selectedTile.x, y: state.selectedTile.y },
      terrainAction: button.action,
    };
    const buttonMetadata = {
      ...actionMetadata,
      terrainActionButton: true,
      terrainButtonAnchor: { x: buttonAnchor.x, y: buttonAnchor.y, z: buttonAnchor.z },
      terrainButtonStackIndex: button.stackIndex,
    };
    const frame = MeshBuilder.CreatePlane(`${button.name}-frame`, { width: buttonSize, height: buttonSize }, scene);
    frame.position = buttonAnchor;
    frame.billboardMode = Mesh.BILLBOARDMODE_ALL;
    frame.material = buttonFrameMaterial;
    frame.parent = parent;
    frame.metadata = buttonMetadata;
    optimizePickableMesh(frame);

    const pad = MeshBuilder.CreatePlane(button.name, { width: buttonFaceSize, height: buttonFaceSize }, scene);
    pad.position = new Vector3(0, 0, -0.01);
    pad.material = button.material;
    pad.parent = frame;
    pad.metadata = actionMetadata;
    optimizePickableMesh(pad);

    button.glyphs.forEach((glyph, index) => {
      const mark = MeshBuilder.CreatePlane(
        `${button.name}-mark-${index}`,
        { width: glyph.width * glyphScale, height: glyph.depth * glyphScale },
        scene,
      );
      mark.position = glyph.offset.scale(glyphScale);
      mark.rotation.z = glyph.rotation;
      mark.material = glyphMaterial;
      mark.parent = pad;
      mark.metadata = actionMetadata;
      optimizePickableMesh(mark);
    });
  }

  const sliders: Array<{
    name: string;
    setting: "brushSize" | "intensity";
    value: number;
    min: number;
    max: number;
    stackIndex: number;
  }> = [
    { name: "terrain-brush-size", setting: "brushSize", value: state.terraformBrushSize, min: 0, max: 8, stackIndex: 0.5 },
    { name: "terrain-impact", setting: "intensity", value: state.terraformIntensity, min: 1, max: 24, stackIndex: -0.5 },
  ];

  for (const slider of sliders) {
    const sliderActionMetadata = {
      tile: { x: state.selectedTile.x, y: state.selectedTile.y },
      terrainSetting: slider.setting,
    };
    const sliderMetadata = {
      ...sliderActionMetadata,
      terrainSliderControl: true,
      terrainSliderAnchor: { x: sliderAnchor.x, y: sliderAnchor.y, z: sliderAnchor.z },
      terrainSliderStackIndex: slider.stackIndex,
    };
    const t = (slider.value - slider.min) / (slider.max - slider.min);
    const frame = MeshBuilder.CreatePlane(`${slider.name}-frame`, { width: 1.22, height: 0.28 }, scene);
    frame.position = sliderAnchor;
    frame.billboardMode = Mesh.BILLBOARDMODE_ALL;
    frame.material = buttonFrameMaterial;
    frame.parent = parent;
    frame.metadata = sliderMetadata;
    optimizePickableMesh(frame);

    const track = MeshBuilder.CreatePlane(`${slider.name}-track`, { width: 1.04, height: 0.08 }, scene);
    track.position = new Vector3(0, 0, -0.01);
    track.material = sliderTrackMaterial;
    track.parent = frame;
    track.metadata = sliderActionMetadata;
    optimizePickableMesh(track);

    const knob = MeshBuilder.CreatePlane(`${slider.name}-knob`, { width: 0.16, height: 0.2 }, scene);
    knob.position = new Vector3((t - 0.5) * 1.04, 0, -0.02);
    knob.material = sliderKnobMaterial;
    knob.parent = frame;
    knob.metadata = sliderActionMetadata;
    optimizePickableMesh(knob);
  }
}

function createBusModelInstance(
  parent: TransformNode,
  template: TransformNode | null,
  busId: string,
  position: Vector3,
  rotationY: number,
) {
  void parent;
  void template;
  void busId;
  void position;
  void rotationY;
  // Keep the handcrafted bus visible; the GLB scale/origin is not reliable enough yet.
  return false;
}

function ensureBusServiceIndicator(
  scene: Scene,
  root: TransformNode,
  busId: string,
  busSize: (typeof VEHICLE_DIMENSIONS)["bus"],
  backingMaterial: StandardMaterial,
  serviceMaterial: StandardMaterial,
) {
  const barWidth = busSize.width * 1.08;
  if (!scene.getMeshByName(`bus-service-back-${busId}`)) {
    const barBack = MeshBuilder.CreateBox(
      `bus-service-back-${busId}`,
      { width: barWidth, depth: metersToWorld(0.1), height: metersToWorld(0.08) },
      scene,
    );
    barBack.position = new Vector3(0, busSize.height * 0.86, 0);
    barBack.material = backingMaterial;
    barBack.parent = root;
    barBack.isPickable = false;
    barBack.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;
  }

  if (!scene.getMeshByName(`bus-service-${busId}`)) {
    const bar = MeshBuilder.CreateBox(
      `bus-service-${busId}`,
      { width: barWidth, depth: metersToWorld(0.12), height: metersToWorld(0.09) },
      scene,
    );
    bar.position = new Vector3(0, busSize.height * 0.88, 0);
    bar.material = serviceMaterial;
    bar.parent = root;
    bar.isPickable = false;
    bar.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_BOUNDINGSPHERE_ONLY;
  }

  for (let index = 0; index < 5; index += 1) {
    scene.getMeshByName(`bus-service-dot-${busId}-${index}`)?.dispose();
  }
}
			
function syncBuses(
  scene: Scene,
  parent: TransformNode,
  state: Pick<GameState, "buses" | "routes" | "roadAlignments" | "tiles" | "depots">,
  busModelTemplate: TransformNode | null,
  busMaterial: StandardMaterial,
  roofMaterial: StandardMaterial,
  glassMaterial: StandardMaterial,
  wheelMaterial: StandardMaterial,
  serviceMaterial: StandardMaterial,
) {
  void busModelTemplate;
  const activeBusIds = new Set(state.buses.map((bus) => bus.id));

  parent.getChildren().forEach((node) => {
    if (node.name.startsWith("bus-root-") && !activeBusIds.has(node.name.replace("bus-root-", ""))) {
      node.dispose();
    }
  });

	  for (const bus of state.buses) {
	    const busSize = VEHICLE_DIMENSIONS.bus;
	    const visualPose = busVisualPose(state as GameState, bus);
	    const busPosition = visualPose.busPosition;
    let root = scene.getTransformNodeByName(`bus-root-${bus.id}`);

    if (!root) {
      root = new TransformNode(`bus-root-${bus.id}`, scene);
      root.parent = parent;

	      const body = MeshBuilder.CreateBox(
	        `bus-${bus.id}`,
	        { width: busSize.width, depth: busSize.length, height: busSize.height },
	        scene,
	      );
	      body.material = busMaterial;
      body.parent = root;
      body.metadata = { busId: bus.id };
      optimizePickableMesh(body);

	      const roof = MeshBuilder.CreateBox(
	        `bus-roof-${bus.id}`,
	        { width: busSize.width * 0.82, depth: busSize.length * 0.66, height: busSize.roofHeight },
	        scene,
	      );
	      roof.position = new Vector3(0, busSize.height * 0.52, -busSize.length * 0.04);
      roof.material = roofMaterial;
      roof.parent = root;
      roof.metadata = { busId: bus.id };
      optimizePickableMesh(roof);

	      const frontWindow = MeshBuilder.CreateBox(
	        `bus-front-window-${bus.id}`,
	        { width: busSize.width * 0.7, depth: metersToWorld(0.14), height: busSize.height * 0.34 },
	        scene,
	      );
	      frontWindow.position = new Vector3(0, busSize.height * 0.26, busSize.length * 0.52);
      frontWindow.material = glassMaterial;
      frontWindow.parent = root;
      frontWindow.metadata = { busId: bus.id };
      optimizePickableMesh(frontWindow);

      for (const side of [-1, 1]) {
	        for (const zOffset of [-0.28, 0, 0.28]) {
	          const windows = MeshBuilder.CreateBox(
	            `bus-side-window-${bus.id}-${side}-${zOffset}`,
	            { width: metersToWorld(0.12), depth: busSize.length * 0.18, height: busSize.height * 0.3 },
	            scene,
	          );
	          windows.position = new Vector3(side * busSize.width * 0.52, busSize.height * 0.24, zOffset * busSize.length);
          windows.material = glassMaterial;
          windows.parent = root;
          windows.metadata = { busId: bus.id };
          optimizePickableMesh(windows);
        }
      }

      for (const side of [-1, 1]) {
        for (const axle of [-1, 1]) {
	          const wheel = MeshBuilder.CreateBox(
	            `bus-wheel-${bus.id}-${side}-${axle}`,
	            { width: busSize.wheelWidth, depth: busSize.wheelLength, height: busSize.wheelHeight },
	            scene,
	          );
	          wheel.position = new Vector3(side * busSize.width * 0.56, -busSize.height * 0.46, axle * busSize.length * 0.32);
          wheel.material = wheelMaterial;
          wheel.parent = root;
          wheel.metadata = { busId: bus.id };
          optimizePickableMesh(wheel);
        }
      }

	    }

	    ensureBusServiceIndicator(scene, root, bus.id, busSize, wheelMaterial, serviceMaterial);
	
	    root.position.copyFrom(busPosition);
	    root.rotation.x = visualPose.rotationX;
    root.rotation.y = visualPose.rotationY;

	    const barBack = scene.getMeshByName(`bus-service-back-${bus.id}`);
	    const charge = scene.getMeshByName(`bus-service-${bus.id}`);
	    const hasService = (bus.dwellRemainingSeconds ?? 0) > 0 && (bus.dwellDurationSeconds ?? 0) > 0;
	    const serviceProgress = hasService
	      ? Math.max(0.02, Math.min(1, 1 - (bus.dwellRemainingSeconds ?? 0) / (bus.dwellDurationSeconds ?? 1)))
	      : 0;
	    if (barBack) {
	      barBack.unfreezeWorldMatrix();
	      barBack.isVisible = hasService;
	    }
	    if (charge) {
	      const barWidth = busSize.width * 1.08;
	      charge.unfreezeWorldMatrix();
	      charge.isVisible = hasService;
	      charge.scaling.x = serviceProgress;
	      charge.position.x = -barWidth * (1 - serviceProgress) * 0.5;
	    }
	  }
}

export function GameCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [fps, setFps] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    let disposed = false;
    let cleanup: (() => void) | undefined;

    void (async () => {
    const engine = await createGameEngine(canvas);
    if (disposed) {
      engine.dispose();
      return;
    }

    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.74, 0.83, 0.9, 1);
    scene.skipPointerMovePicking = false;

    const camera = new ArcRotateCamera(
      "isometric-camera",
      -Math.PI / 4,
      Math.PI / 3,
      54,
      new Vector3(0, 0, 0),
      scene,
    );
	    camera.lowerRadiusLimit = 7;
	    camera.upperRadiusLimit = 130;
	    camera.lowerBetaLimit = 0.45;
		    camera.upperBetaLimit = 1.42;
		    camera.panningSensibility = MAIN_CAMERA_PANNING_SENSIBILITY;
		    camera.wheelDeltaPercentage = MAIN_CAMERA_WHEEL_DELTA_PERCENTAGE;
		    camera.inertia = MAIN_CAMERA_INERTIA;
		    camera.panningInertia = MAIN_CAMERA_PANNING_INERTIA;
		    attachGameCameraControls(camera);

    const panelCameras = new Map<string, ArcRotateCamera>();
    const panelCameraOffsets = new Map<string, Vector3>();
    const panelCameraTargets = new Map<string, Vector3>();
    syncCameraViewports(scene, camera, panelCameras, useGameStore.getState());

    const hemi = new HemisphericLight("hemi", new Vector3(0, 1, 0), scene);
    hemi.intensity = 0.72;

    const sun = new DirectionalLight("sun", new Vector3(-0.7, -1.4, -0.5), scene);
    sun.intensity = 0.55;

    const terrainColorMaterial = createTerrainColorMaterial(scene);
    const waterMaterial = createMaterial(scene, "water", new Color3(0.08, 0.48, 0.82));
    waterMaterial.emissiveColor = new Color3(0.03, 0.18, 0.28);
    waterMaterial.specularColor = new Color3(0.68, 0.84, 0.92);
    waterMaterial.backFaceCulling = false;
    waterMaterial.alpha = 0.88;
    const roadMaterial = createMaterial(scene, "road", new Color3(0.28, 0.28, 0.25));
    const roadStripeMaterial = createMaterial(scene, "road-stripe", new Color3(0.95, 0.68, 0.2));
	    const routeFastMaterial = createMaterial(scene, "route-fast", new Color3(0.16, 0.86, 0.26));
	    const routeMediumMaterial = createMaterial(scene, "route-medium", new Color3(1, 0.74, 0.16));
	    const routeSlowMaterial = createMaterial(scene, "route-slow", new Color3(0.94, 0.18, 0.1));
	    const busTrajectoryMaterial = createMaterial(scene, "bus-trajectory", new Color3(0.08, 0.7, 1));
	    routeFastMaterial.emissiveColor = new Color3(0.02, 0.26, 0.05);
	    routeMediumMaterial.emissiveColor = new Color3(0.32, 0.18, 0.02);
	    routeSlowMaterial.emissiveColor = new Color3(0.32, 0.04, 0.02);
	    busTrajectoryMaterial.emissiveColor = new Color3(0.02, 0.32, 0.48);
	    busTrajectoryMaterial.alpha = 0.92;
    const routeMaterials: RouteSpeedMaterials = {
      fast: routeFastMaterial,
      medium: routeMediumMaterial,
      slow: routeSlowMaterial,
    };
    const roadPreviewMaterial = createMaterial(scene, "road-preview", new Color3(0.2, 0.88, 1));
    roadPreviewMaterial.emissiveColor = new Color3(0.03, 0.42, 0.55);
    roadPreviewMaterial.alpha = 0.82;
    const invalidRoadPreviewMaterial = createMaterial(scene, "road-preview-invalid", new Color3(1, 0.12, 0.08));
    invalidRoadPreviewMaterial.emissiveColor = new Color3(0.4, 0.02, 0.01);
    invalidRoadPreviewMaterial.alpha = 0.86;
    const hoverMaterial = createMaterial(scene, "hover", new Color3(1, 0.93, 0.45));
    hoverMaterial.alpha = 0.68;
    const selectionMaterial = createMaterial(scene, "selection", new Color3(1, 0.48, 0.22));
    selectionMaterial.alpha = 0.8;
    const terrainUpMaterial = createMaterial(scene, "terrain-up", new Color3(0.18, 0.82, 0.28));
    terrainUpMaterial.emissiveColor = new Color3(0.02, 0.28, 0.06);
    const terrainDownMaterial = createMaterial(scene, "terrain-down", new Color3(0.92, 0.24, 0.12));
    terrainDownMaterial.emissiveColor = new Color3(0.32, 0.04, 0.02);
    const terrainUndoMaterial = createMaterial(scene, "terrain-undo", new Color3(0.96, 0.62, 0.12));
    terrainUndoMaterial.emissiveColor = new Color3(0.26, 0.12, 0.02);
    const terrainGlyphMaterial = createMaterial(scene, "terrain-glyph", new Color3(0.96, 0.98, 0.9));
    terrainGlyphMaterial.emissiveColor = new Color3(0.22, 0.22, 0.18);
    const terrainButtonFrameMaterial = createMaterial(scene, "terrain-button-frame", new Color3(0.13, 0.18, 0.15));
    terrainButtonFrameMaterial.emissiveColor = new Color3(0.02, 0.03, 0.025);
    const terrainButtonHoverFrameMaterial = createMaterial(scene, "terrain-button-frame-hover", new Color3(0.25, 0.34, 0.28));
    terrainButtonHoverFrameMaterial.emissiveColor = new Color3(0.06, 0.1, 0.08);
    const terrainSliderTrackMaterial = createMaterial(scene, "terrain-slider-track", new Color3(0.74, 0.82, 0.74));
    terrainSliderTrackMaterial.emissiveColor = new Color3(0.12, 0.16, 0.12);
    const terrainSliderKnobMaterial = createMaterial(scene, "terrain-slider-knob", new Color3(1, 0.92, 0.36));
    terrainSliderKnobMaterial.emissiveColor = new Color3(0.22, 0.16, 0.02);
    const terrainBrushRingMaterial = createMaterial(scene, "terrain-brush-ring", new Color3(1, 0.92, 0.32));
    terrainBrushRingMaterial.emissiveColor = new Color3(0.32, 0.22, 0.02);
    terrainBrushRingMaterial.alpha = 0.34;
    const contactShadowMaterial = createMaterial(scene, "contact-shadow", new Color3(0.02, 0.025, 0.018));
    contactShadowMaterial.alpha = 0.2;
    contactShadowMaterial.backFaceCulling = false;
    contactShadowMaterial.specularColor = Color3.Black();
	    const stopMaterial = createMaterial(scene, "stop", new Color3(0.91, 0.24, 0.26));
	    const activeStopMaterial = createMaterial(scene, "active-stop", new Color3(1, 0.78, 0.22));
	    const stopPlatformMaterial = createMaterial(scene, "stop-platform", new Color3(0.46, 0.45, 0.39));
	    const stopRoofMaterial = createMaterial(scene, "stop-roof-dark", new Color3(0.18, 0.16, 0.14));
	    const stopWoodMaterial = createMaterial(scene, "stop-wood", new Color3(0.64, 0.34, 0.17));
	    const stopFrameMaterial = createMaterial(scene, "stop-frame", new Color3(0.08, 0.07, 0.06));
	    const stopPanelMaterial = createMaterial(scene, "stop-panel", new Color3(0.78, 0.67, 0.52));
	    const stopMaterials: StopMaterials = {
	      accent: stopMaterial,
	      selected: activeStopMaterial,
	      road: roadMaterial,
	      platform: stopPlatformMaterial,
	      roof: stopRoofMaterial,
	      wood: stopWoodMaterial,
	      frame: stopFrameMaterial,
	      panel: stopPanelMaterial,
	    };
	    const depotMaterial = createMaterial(scene, "depot", new Color3(0.72, 0.42, 0.18));
    const depotRoofMaterial = createMaterial(scene, "depot-roof", new Color3(0.36, 0.28, 0.22));
    const cityMaterial = createMaterial(scene, "city", new Color3(0.72, 0.36, 0.2));
    const cityRoofMaterial = createMaterial(scene, "city-roof", new Color3(0.28, 0.21, 0.16));
    const industryMaterial = createMaterial(scene, "industry", new Color3(0.36, 0.5, 0.28));
    const industryAccentMaterial = createMaterial(scene, "industry-accent", new Color3(0.72, 0.56, 0.32));
    const busMaterial = createMaterial(scene, "bus", new Color3(0.08, 0.24, 0.78));
    const roofMaterial = createMaterial(scene, "bus-roof", new Color3(0.98, 0.96, 0.82));
    const glassMaterial = createMaterial(scene, "bus-glass", new Color3(0.62, 0.85, 0.96));
    const wheelMaterial = createMaterial(scene, "bus-wheel", new Color3(0.05, 0.06, 0.07));
    const serviceMaterial = createMaterial(scene, "bus-service", new Color3(0.18, 0.86, 0.28));
    glassMaterial.emissiveColor = new Color3(0.05, 0.1, 0.12);
    serviceMaterial.emissiveColor = new Color3(0.04, 0.36, 0.08);
    [
      waterMaterial,
      roadMaterial,
      roadStripeMaterial,
	      routeFastMaterial,
	      routeMediumMaterial,
	      routeSlowMaterial,
	      busTrajectoryMaterial,
      roadPreviewMaterial,
      invalidRoadPreviewMaterial,
      hoverMaterial,
      selectionMaterial,
      terrainUpMaterial,
      terrainDownMaterial,
      terrainUndoMaterial,
      terrainGlyphMaterial,
      terrainButtonFrameMaterial,
      terrainButtonHoverFrameMaterial,
      terrainSliderTrackMaterial,
      terrainSliderKnobMaterial,
	      terrainBrushRingMaterial,
	      contactShadowMaterial,
	      stopMaterial,
	      activeStopMaterial,
	      stopPlatformMaterial,
	      stopRoofMaterial,
	      stopWoodMaterial,
	      stopFrameMaterial,
	      stopPanelMaterial,
	      depotMaterial,
      depotRoofMaterial,
      cityMaterial,
      cityRoofMaterial,
      industryMaterial,
      industryAccentMaterial,
      busMaterial,
      roofMaterial,
      glassMaterial,
      wheelMaterial,
      serviceMaterial,
    ].forEach((material) => material.freeze());

    const roadsNode = new TransformNode("roads", scene);
    const terrainNode = new TransformNode("terrain", scene);
    const contactShadowsNode = new TransformNode("contact-shadows", scene);
    const placesNode = new TransformNode("places", scene);
    const stopsNode = new TransformNode("stops", scene);
    const depotsNode = new TransformNode("depots", scene);
	    const routesNode = new TransformNode("routes", scene);
	    const busTrajectoryNode = new TransformNode("bus-trajectory", scene);
	    const busesNode = new TransformNode("buses", scene);
    const roadPreviewNode = new TransformNode("road-preview", scene);
    const terrainControlsNode = new TransformNode("terrain-controls", scene);
    let busModelTemplate: TransformNode | null = null;

    const initialState = sceneState(useGameStore.getState());
    syncTerrain(scene, terrainNode, initialState, terrainColorMaterial, waterMaterial);
    syncContactShadows(scene, contactShadowsNode, initialState, contactShadowMaterial);

    const hover = MeshBuilder.CreateBox("hover", { width: 1.02, depth: 1.02, height: 0.055 }, scene);
    hover.material = hoverMaterial;
    hover.isVisible = false;

    const selection = MeshBuilder.CreateBox("selection", { width: 1.08, depth: 1.08, height: 0.06 }, scene);
    selection.material = selectionMaterial;
    selection.isVisible = false;

    syncRoads(scene, roadsNode, initialState, roadMaterial, roadStripeMaterial);
    syncPlaces(scene, placesNode, initialState, cityMaterial, cityRoofMaterial, industryMaterial, industryAccentMaterial);
    syncStops(scene, stopsNode, initialState, stopMaterials);
	    syncDepots(scene, depotsNode, initialState, depotMaterial, depotRoofMaterial, roadStripeMaterial, roadMaterial);
	    syncRoutes(scene, routesNode, initialState, routeMaterials);
	    syncSelectedBusTrajectory(scene, busTrajectoryNode, initialState, busTrajectoryMaterial);
	    syncBuses(scene, busesNode, initialState, busModelTemplate, busMaterial, roofMaterial, glassMaterial, wheelMaterial, serviceMaterial);
    syncContactShadows(scene, contactShadowsNode, initialState, contactShadowMaterial);
    void loadBusModelTemplate(scene).then((template) => {
      if (disposed || !template) {
        template?.dispose();
        return;
      }

      busModelTemplate = template;
      syncBuses(
        scene,
        busesNode,
        sceneState(useGameStore.getState()),
        busModelTemplate,
        busMaterial,
        roofMaterial,
        glassMaterial,
        wheelMaterial,
        serviceMaterial,
      );
    });
    syncTerrainControls(
      scene,
      terrainControlsNode,
      initialState,
      terrainUpMaterial,
      terrainDownMaterial,
      terrainUndoMaterial,
      terrainGlyphMaterial,
      terrainButtonFrameMaterial,
      terrainSliderTrackMaterial,
      terrainSliderKnobMaterial,
      terrainBrushRingMaterial,
    );
    syncTerrainButtonLayout(camera, terrainControlsNode);
    syncRoadPreview(
      scene,
      roadPreviewNode,
      initialState,
      roadPreviewMaterial,
      invalidRoadPreviewMaterial,
      activeStopMaterial,
      selectionMaterial,
      null,
    );

    let lastHoverKey = "";
    let singleClickTimer: number | null = null;
    let activeControlDrag: { roadAlignmentId: string; controlIndex: number; roadNodeId?: string } | null = null;
    let activeCurveRadiusDrag: { roadAlignmentId: string; controlIndex: number } | null = null;
    let cameraDetachedForToolClick = false;
	    let hoveredHandleMesh: AbstractMesh | null = null;
	    let hoveredTerrainFrame: AbstractMesh | null = null;
	    let hoveredRoadControl: { roadAlignmentId: string; controlIndex: number } | null = null;
	    let activeTerrainSlider: { setting: "brushSize" | "intensity"; frame: AbstractMesh } | null = null;
	    let pendingRoadClick:
	      | { coord: Coord; screenX: number; screenY: number; startedAt: number; detail: number }
	      | null = null;
	    let activePanelDrag:
	      | {
	          busId: string;
	          mode: "orbit" | "pan";
	          startX: number;
	          startY: number;
	          startAlpha: number;
	          startBeta: number;
	          startOffset: Vector3;
	          moved: boolean;
	        }
	      | null = null;
	    const panelViewportAt = (clientX: number, clientY: number) => {
	      const state = useGameStore.getState();
	      const viewports = state.busCameraViewports;
	      const openBusIds = new Set(state.openBusPanelIds);
	      const viewportWidth = typeof window !== "undefined" ? window.innerWidth : Number.POSITIVE_INFINITY;
	      const viewportHeight = typeof window !== "undefined" ? window.innerHeight : Number.POSITIVE_INFINITY;
	      return Object.entries(viewports)
	        .filter(([busId, rect]) =>
	          openBusIds.has(busId) &&
	          panelCameras.has(busId) &&
	          Number.isFinite(rect.x) &&
	          Number.isFinite(rect.y) &&
	          Number.isFinite(rect.width) &&
	          Number.isFinite(rect.height) &&
	          rect.width > 16 &&
	          rect.height > 16 &&
	          rect.x < viewportWidth &&
	          rect.y < viewportHeight &&
	          rect.x + rect.width > 0 &&
	          rect.y + rect.height > 0,
	        )
	        .reverse()
	        .find(([, rect]) =>
	          clientX >= rect.x &&
	          clientX <= rect.x + rect.width &&
	          clientY >= rect.y &&
	          clientY <= rect.y + rect.height,
	        ) ?? null;
	    };
	    const pickPanelScene = (clientX: number, clientY: number, panelCamera: ArcRotateCamera) => {
	      const bounds = canvas.getBoundingClientRect();
	      return scene.pick(clientX - bounds.left, clientY - bounds.top, undefined, false, panelCamera);
	    };
	    const handlePanelPick = (clientX: number, clientY: number, panelCamera: ArcRotateCamera) => {
	      const pick = pickPanelScene(clientX, clientY, panelCamera);
	      const metadata = pick?.pickedMesh?.metadata as { busId?: string; stopId?: string; depotId?: string; tile?: Coord } | undefined;
	      if (metadata?.busId) {
	        useGameStore.getState().selectBus(metadata.busId);
	        return;
	      }
	      if (metadata?.tile) {
	        useGameStore.getState().selectTile(metadata.tile);
	      }
	    };
	    const handlePanelWheel = (event: WheelEvent) => {
	      const panelHit = panelViewportAt(event.clientX, event.clientY);
	      if (!panelHit) {
	        return;
	      }
	      const panelCamera = panelCameras.get(panelHit[0]);
	      if (!panelCamera) {
	        return;
	      }
	      event.preventDefault();
	      event.stopImmediatePropagation();
	      const factor = event.deltaY > 0 ? PANEL_CAMERA_WHEEL_FACTOR : 1 / PANEL_CAMERA_WHEEL_FACTOR;
	      panelCamera.radius = Math.max(panelCamera.lowerRadiusLimit ?? 1.8, Math.min(panelCamera.upperRadiusLimit ?? 30, panelCamera.radius * factor));
	    };
	    const handlePanelPointerDown = (event: PointerEvent) => {
	      const panelHit = panelViewportAt(event.clientX, event.clientY);
	      if (!panelHit) {
	        return;
	      }

	      const panelCamera = panelCameras.get(panelHit[0]);
	      if (!panelCamera) {
	        return;
	      }

	      event.preventDefault();
	      event.stopImmediatePropagation();
	      canvas.setPointerCapture?.(event.pointerId);
	      activePanelDrag = {
	        busId: panelHit[0],
	        mode: event.button === 1 || event.button === 2 || event.shiftKey ? "pan" : "orbit",
	        startX: event.clientX,
	        startY: event.clientY,
	        startAlpha: panelCamera.alpha,
	        startBeta: panelCamera.beta,
	        startOffset: (panelCameraOffsets.get(panelHit[0]) ?? Vector3.Zero()).clone(),
	        moved: false,
	      };
	      camera.detachControl();
	      cameraDetachedForToolClick = true;
	    };
	    const handlePanelPointerMove = (event: PointerEvent) => {
	      if (!activePanelDrag) {
	        return;
	      }

	      const panelCamera = panelCameras.get(activePanelDrag.busId);
	      if (!panelCamera) {
	        activePanelDrag = null;
	        return;
	      }

	      event.preventDefault();
	      event.stopImmediatePropagation();
	      const dx = event.clientX - activePanelDrag.startX;
	      const dy = event.clientY - activePanelDrag.startY;
	      activePanelDrag.moved = activePanelDrag.moved || Math.hypot(dx, dy) > 4;

	      if (activePanelDrag.mode === "orbit") {
	        panelCamera.alpha = activePanelDrag.startAlpha - dx * 0.006;
	        panelCamera.beta = Math.max(
	          panelCamera.lowerBetaLimit ?? 0.45,
	          Math.min(panelCamera.upperBetaLimit ?? 1.42, activePanelDrag.startBeta - dy * 0.006),
	        );
	      } else {
	        const scale = Math.max(0.004, panelCamera.radius * 0.0024);
	        const right = panelCamera.getDirection(Vector3.Right()).scale(-dx * scale);
	        const up = panelCamera.getDirection(Vector3.Up()).scale(dy * scale);
	        panelCameraOffsets.set(activePanelDrag.busId, activePanelDrag.startOffset.add(right).add(up));
	      }
	    };
	    const handlePanelPointerUp = (event: PointerEvent) => {
	      if (!activePanelDrag) {
	        return;
	      }

	      const panelCamera = panelCameras.get(activePanelDrag.busId);
	      event.preventDefault();
	      event.stopImmediatePropagation();
	      canvas.releasePointerCapture?.(event.pointerId);
	      if (panelCamera && !activePanelDrag.moved) {
	        handlePanelPick(event.clientX, event.clientY, panelCamera);
	      }
	      activePanelDrag = null;
	      attachGameCameraControls(camera);
	      cameraDetachedForToolClick = false;
	    };
	    const pointerObserver = scene.onPointerObservable.add((event) => {
	      const pointerEvent = event.event instanceof PointerEvent || event.event instanceof MouseEvent ? event.event : null;
	      const panelHit = pointerEvent ? panelViewportAt(pointerEvent.clientX, pointerEvent.clientY) : null;

	      if (event.type === PointerEventTypes.POINTERDOWN && panelHit && pointerEvent) {
	        const panelCamera = panelCameras.get(panelHit[0]);
	        if (panelCamera) {
	          activePanelDrag = {
	            busId: panelHit[0],
	            mode: pointerEvent.button === 1 || pointerEvent.button === 2 || pointerEvent.shiftKey ? "pan" : "orbit",
	            startX: pointerEvent.clientX,
	            startY: pointerEvent.clientY,
	            startAlpha: panelCamera.alpha,
	            startBeta: panelCamera.beta,
	            startOffset: (panelCameraOffsets.get(panelHit[0]) ?? Vector3.Zero()).clone(),
	            moved: false,
	          };
	          camera.detachControl();
	          cameraDetachedForToolClick = true;
	          return;
	        }
	      }

	      if (event.type === PointerEventTypes.POINTERMOVE && activePanelDrag && pointerEvent) {
	        const panelCamera = panelCameras.get(activePanelDrag.busId);
	        if (!panelCamera) {
	          activePanelDrag = null;
	          return;
	        }
	        const dx = pointerEvent.clientX - activePanelDrag.startX;
	        const dy = pointerEvent.clientY - activePanelDrag.startY;
	        activePanelDrag.moved = activePanelDrag.moved || Math.hypot(dx, dy) > 4;

	        if (activePanelDrag.mode === "orbit") {
	          panelCamera.alpha = activePanelDrag.startAlpha - dx * 0.006;
	          panelCamera.beta = Math.max(panelCamera.lowerBetaLimit ?? 0.45, Math.min(panelCamera.upperBetaLimit ?? 1.42, activePanelDrag.startBeta - dy * 0.006));
	        } else {
	          const scale = Math.max(0.0026, panelCamera.radius * PANEL_CAMERA_PAN_SCALE);
	          const right = panelCamera.getDirection(Vector3.Right()).scale(-dx * scale);
	          const up = panelCamera.getDirection(Vector3.Up()).scale(dy * scale);
	          panelCameraOffsets.set(activePanelDrag.busId, activePanelDrag.startOffset.add(right).add(up));
	        }
	        return;
	      }

	      if (event.type === PointerEventTypes.POINTERUP && activePanelDrag && pointerEvent) {
	        const panelCamera = panelCameras.get(activePanelDrag.busId);
	        if (panelCamera && !activePanelDrag.moved) {
	          handlePanelPick(pointerEvent.clientX, pointerEvent.clientY, panelCamera);
	        }
	        activePanelDrag = null;
	        attachGameCameraControls(camera);
	        cameraDetachedForToolClick = false;
	        return;
	      }

	      if (panelHit) {
	        return;
	      }

	      const metadata = event.pickInfo?.pickedMesh?.metadata as
        | {
            tile?: Coord;
            roadAlignmentId?: string;
            controlIndex?: number;
            roadNodeId?: string;
            busId?: string;
            stopId?: string;
	            depotId?: string;
	            curveRadiusControlIndex?: number;
	            terrainAction?: "raise" | "lower" | "apply" | "cancel" | "undo";
	            terrainSetting?: "brushSize" | "intensity";
		          }
	        | undefined;
      const metadataTile = metadata?.tile;
      const roadAlignmentId = metadata?.roadAlignmentId;
      const controlIndex = metadata?.controlIndex;
      const roadNodeId = metadata?.roadNodeId;
      const busId = metadata?.busId;
      const stopId = metadata?.stopId;
	      const depotId = metadata?.depotId;
	      const curveRadiusControlIndex = metadata?.curveRadiusControlIndex;
	      const terrainAction = metadata?.terrainAction;
	      const terrainSetting = metadata?.terrainSetting;
      const pickedCoord = event.pickInfo?.pickedPoint
        ? worldPointToCoord(event.pickInfo.pickedPoint, useGameStore.getState().tiles)
        : metadataTile;
      const tile = metadataTile ?? pickedCoord;
      const selectedTool = useGameStore.getState().selectedTool;
      const isBuildingRoad = selectedTool === "build-road";

	      if (event.type === PointerEventTypes.POINTERMOVE) {
	        const pickedMesh = event.pickInfo?.pickedMesh ?? null;
	        const terrainFrame = terrainControlFrameFromMesh(pickedMesh);
	        if (hoveredTerrainFrame && hoveredTerrainFrame !== terrainFrame) {
	          hoveredTerrainFrame.material = terrainButtonFrameMaterial;
	          hoveredTerrainFrame = null;
	        }
	        if (terrainFrame && hoveredTerrainFrame !== terrainFrame) {
	          hoveredTerrainFrame = terrainFrame;
	          hoveredTerrainFrame.material = terrainButtonHoverFrameMaterial;
	        }

	        if (activeTerrainSlider) {
	          const pick = scene.pick(scene.pointerX, scene.pointerY, (mesh) => mesh === activeTerrainSlider?.frame);
	          if (pick?.pickedPoint) {
	            const value = terrainSliderValueFromPick(activeTerrainSlider.frame, pick.pickedPoint, activeTerrainSlider.setting);
	            if (activeTerrainSlider.setting === "brushSize") {
	              useGameStore.getState().setTerraformBrushSize(value);
	            } else {
	              useGameStore.getState().setTerraformIntensity(value);
	            }
	          }
	          return;
	        }

	        const isHandleHover =
          Boolean(pickedMesh?.name.startsWith("road-control-")) ||
          Boolean(pickedMesh?.name.startsWith("road-preview-handle-"));
        const nextHoveredRoadControl =
          isHandleHover && roadAlignmentId && controlIndex !== undefined
            ? { roadAlignmentId, controlIndex }
            : null;
        const hoveredControlChanged =
          nextHoveredRoadControl?.roadAlignmentId !== hoveredRoadControl?.roadAlignmentId ||
          nextHoveredRoadControl?.controlIndex !== hoveredRoadControl?.controlIndex;
        if (hoveredControlChanged) {
          hoveredRoadControl = nextHoveredRoadControl;
	          syncRoadPreview(
	            scene,
	            roadPreviewNode,
	            sceneState(useGameStore.getState()),
	            roadPreviewMaterial,
	            invalidRoadPreviewMaterial,
	            activeStopMaterial,
            selectionMaterial,
            hoveredRoadControl,
          );
        }
        if (hoveredHandleMesh && hoveredHandleMesh !== pickedMesh) {
          hoveredHandleMesh.material = activeStopMaterial;
          hoveredHandleMesh = null;
        }
        if (isHandleHover && pickedMesh && hoveredHandleMesh !== pickedMesh) {
          hoveredHandleMesh = pickedMesh;
          hoveredHandleMesh.material = roadPreviewMaterial;
        }

        if (activeCurveRadiusDrag) {
          const pick = scene.pick(scene.pointerX, scene.pointerY, (mesh) => mesh.name.startsWith("tile-"));
          const groundPoint = pick?.pickedPoint;
          const alignment = useGameStore
            .getState()
            .roadAlignments.find((candidate) => candidate.id === activeCurveRadiusDrag?.roadAlignmentId);
          const controlPoint = alignment?.controlPoints[activeCurveRadiusDrag.controlIndex];
          if (groundPoint && controlPoint) {
            const roadPoint = worldPointToRoadPoint(groundPoint, useGameStore.getState().tiles);
            const radius = curveRadiusFromRingDragDistance(coordDistance(roadPoint, controlPoint));
            useGameStore
              .getState()
              .setRoadCurveRadius(activeCurveRadiusDrag.roadAlignmentId, activeCurveRadiusDrag.controlIndex, radius);
          }
          return;
        }

        if (activeControlDrag) {
          const coord = pickGroundCoord(scene, useGameStore.getState().tiles) ?? pickedCoord;
          if (coord) {
            if (activeControlDrag.roadNodeId) {
              useGameStore.getState().moveRoadNode(activeControlDrag.roadNodeId, coord);
            } else {
              useGameStore
                .getState()
                .moveRoadControlPoint(activeControlDrag.roadAlignmentId, activeControlDrag.controlIndex, coord);
            }
          }
          return;
        }

        const nextKey = tile ? `${tile.x},${tile.y}` : "";
        if (nextKey !== lastHoverKey) {
          lastHoverKey = nextKey;
          useGameStore.getState().setHoveredTile(tile ?? null);
        }
      }

		      if (event.type === PointerEventTypes.POINTERDOWN && (pickedCoord || terrainSetting)) {
		        if (terrainSetting && event.pickInfo?.pickedPoint) {
		          if (event.event instanceof MouseEvent && event.event.button !== 0) {
		            return;
		          }

		          const frame = terrainControlFrameFromMesh(event.pickInfo.pickedMesh ?? null);
		          if (frame) {
		            const value = terrainSliderValueFromPick(frame, event.pickInfo.pickedPoint, terrainSetting);
		            if (terrainSetting === "brushSize") {
		              useGameStore.getState().setTerraformBrushSize(value);
		            } else {
		              useGameStore.getState().setTerraformIntensity(value);
		            }
		            activeTerrainSlider = { setting: terrainSetting, frame };
		            camera.detachControl();
		            cameraDetachedForToolClick = true;
		            return;
		          }
		        }

		        if (!pickedCoord) {
		          return;
		        }

		        if (terrainAction && metadataTile) {
	          if (event.event instanceof MouseEvent && event.event.button !== 0) {
	            return;
	          }

	          camera.detachControl();
	          cameraDetachedForToolClick = true;
	          if (terrainAction === "apply") {
	            useGameStore.getState().applyTerrainTool();
	          } else if (terrainAction === "cancel") {
	            useGameStore.getState().cancelTerrainTool();
	          } else if (terrainAction === "undo") {
	            useGameStore.getState().undoTerrainTool();
	          } else {
	            useGameStore.getState().nudgeTerrain(metadataTile, terrainAction === "raise" ? 1 : -1);
	          }
	          return;
	        }

	        if (selectedTool === "remove-road") {
          if (event.event instanceof MouseEvent && event.event.button !== 0) {
            return;
          }

          camera.detachControl();
          cameraDetachedForToolClick = true;
          if (busId) {
            useGameStore.getState().removeBus(busId);
            return;
          }
          if (stopId) {
            useGameStore.getState().removeStop(stopId);
            return;
          }
          if (depotId) {
            useGameStore.getState().removeDepot(depotId);
            return;
          }
		          useGameStore.getState().handleTileClick(pickedCoord);
		          return;
		        }

        if (selectedTool === "create-route") {
          if (event.event instanceof MouseEvent && event.event.button !== 0) {
            return;
          }

          camera.detachControl();
          cameraDetachedForToolClick = true;
          if (stopId) {
            useGameStore.getState().selectStopForRoute(stopId);
            return;
          }
          useGameStore.getState().handleTileClick(metadataTile ?? pickedCoord);
          return;
        }
	
		        if (isBuildingRoad) {
	          if (event.event instanceof MouseEvent && event.event.button !== 0) {
	            return;
	          }
	
	          camera.detachControl();
	          cameraDetachedForToolClick = true;
	          const mouseEvent = event.event instanceof MouseEvent ? event.event : null;
	          pendingRoadClick = {
	            coord: pickedCoord,
            screenX: mouseEvent?.clientX ?? scene.pointerX,
            screenY: mouseEvent?.clientY ?? scene.pointerY,
            startedAt: performance.now(),
            detail: mouseEvent?.detail ?? 1,
          };
          return;
        }

        if (busId) {
          useGameStore.getState().selectBus(busId);
          return;
        }

        if (roadAlignmentId && curveRadiusControlIndex !== undefined) {
          activeCurveRadiusDrag = { roadAlignmentId, controlIndex: curveRadiusControlIndex };
          camera.detachControl();
          useGameStore.getState().handleRoadClick(roadAlignmentId, pickedCoord);
          return;
        }

        if (roadAlignmentId && controlIndex !== undefined) {
          activeControlDrag = { roadAlignmentId, controlIndex, roadNodeId };
          camera.detachControl();
          useGameStore.getState().handleRoadClick(roadAlignmentId, pickedCoord);
          return;
        }

        const detail = event.event instanceof MouseEvent ? event.event.detail : 1;

        if (detail >= 2) {
          if (singleClickTimer) {
            window.clearTimeout(singleClickTimer);
            singleClickTimer = null;
          }
          if (roadAlignmentId) {
            useGameStore.getState().handleRoadDoubleClick(roadAlignmentId, pickedCoord);
            return;
          }
          useGameStore.getState().handleTileDoubleClick(pickedCoord);
          return;
        }

        if (singleClickTimer) {
          window.clearTimeout(singleClickTimer);
        }

        singleClickTimer = window.setTimeout(() => {
          singleClickTimer = null;
          if (roadAlignmentId) {
            useGameStore.getState().handleRoadClick(roadAlignmentId, pickedCoord);
            return;
          }
          useGameStore.getState().handleTileClick(pickedCoord);
        }, 180);
      }

      if (event.type === PointerEventTypes.POINTERUP && activeControlDrag) {
        activeControlDrag = null;
        attachGameCameraControls(camera);
      }

      if (event.type === PointerEventTypes.POINTERUP && activeCurveRadiusDrag) {
        activeCurveRadiusDrag = null;
        attachGameCameraControls(camera);
      }

      if (event.type === PointerEventTypes.POINTERUP && activeTerrainSlider) {
        activeTerrainSlider = null;
        attachGameCameraControls(camera);
      }

      if (event.type === PointerEventTypes.POINTERUP && pendingRoadClick) {
        const mouseEvent = event.event instanceof MouseEvent ? event.event : null;
        const deltaX = (mouseEvent?.clientX ?? scene.pointerX) - pendingRoadClick.screenX;
        const deltaY = (mouseEvent?.clientY ?? scene.pointerY) - pendingRoadClick.screenY;
        const moved = Math.hypot(deltaX, deltaY);
        const heldMs = performance.now() - pendingRoadClick.startedAt;
        const click = pendingRoadClick;
        pendingRoadClick = null;

        if (moved > 7 || heldMs > 260) {
          return;
        }

        if (click.detail >= 2) {
          if (singleClickTimer) {
            window.clearTimeout(singleClickTimer);
            singleClickTimer = null;
          }
          useGameStore.getState().handleTileDoubleClick(click.coord);
          return;
        }

        if (singleClickTimer) {
          window.clearTimeout(singleClickTimer);
        }

        singleClickTimer = window.setTimeout(() => {
          singleClickTimer = null;
          useGameStore.getState().handleTileClick(click.coord);
        }, 180);
      }

      if (event.type === PointerEventTypes.POINTERUP && cameraDetachedForToolClick) {
        cameraDetachedForToolClick = false;
        attachGameCameraControls(camera);
      }
    });

		    let busTrajectorySignature = selectedBusTrajectorySignature(initialState);
		    const unsubscribe = useGameStore.subscribe((state, previous) => {
	      const visibleState = sceneState(state);
	      const previousVisibleState = sceneState(previous);
	      const visibleTilesChanged = visibleState.tiles !== previousVisibleState.tiles;

	      if (visibleTilesChanged || state.roadAlignments !== previous.roadAlignments) {
        syncRoads(scene, roadsNode, visibleState, roadMaterial, roadStripeMaterial);
	      }
	
		      if (
		        visibleTilesChanged ||
		        state.cities !== previous.cities ||
		        state.industries !== previous.industries ||
		        state.depots !== previous.depots ||
		        state.stops !== previous.stops ||
		        state.showGrid !== previous.showGrid
		      ) {
		        syncTerrain(scene, terrainNode, visibleState, terrainColorMaterial, waterMaterial);
		      }
	
	      if (
	        state.hoveredTile !== previous.hoveredTile ||
	        state.roadDraftPoints !== previous.roadDraftPoints ||
	        state.roadAlignments !== previous.roadAlignments ||
	        state.selectedRoadAlignmentId !== previous.selectedRoadAlignmentId ||
	        state.selectedTool !== previous.selectedTool ||
	        visibleTilesChanged
	      ) {
	        syncRoadPreview(
	          scene,
	          roadPreviewNode,
	          visibleState,
          roadPreviewMaterial,
          invalidRoadPreviewMaterial,
          activeStopMaterial,
          selectionMaterial,
          hoveredRoadControl,
        );
      }

	      if (
		        state.stops !== previous.stops ||
		        state.routes !== previous.routes ||
		        state.routeDraftStopIds !== previous.routeDraftStopIds ||
		        state.selectedRouteId !== previous.selectedRouteId ||
		        state.roadAlignments !== previous.roadAlignments ||
		        visibleTilesChanged
	      ) {
		        syncStops(scene, stopsNode, visibleState, stopMaterials);
	      }
	
	      if (state.depots !== previous.depots || state.roadAlignments !== previous.roadAlignments || visibleTilesChanged) {
		        syncDepots(scene, depotsNode, visibleState, depotMaterial, depotRoofMaterial, roadStripeMaterial, roadMaterial);
	      }
	
	      if (state.cities !== previous.cities || state.industries !== previous.industries || visibleTilesChanged) {
	        syncPlaces(scene, placesNode, visibleState, cityMaterial, cityRoofMaterial, industryMaterial, industryAccentMaterial);
	      }

	      if (
	        state.routes !== previous.routes ||
	        state.roadAlignments !== previous.roadAlignments ||
	        state.selectedTile !== previous.selectedTile ||
		        state.selectedBusId !== previous.selectedBusId ||
		        state.selectedRouteId !== previous.selectedRouteId ||
		        state.stops !== previous.stops ||
	        state.selectedTool !== previous.selectedTool ||
        state.routeDraftStopIds !== previous.routeDraftStopIds ||
	        visibleTilesChanged
	      ) {
		        syncRoutes(scene, routesNode, visibleState, routeMaterials);
		      }

		      const nextBusTrajectorySignature = selectedBusTrajectorySignature(visibleState);
		      if (
		        nextBusTrajectorySignature !== busTrajectorySignature ||
		        state.roadAlignments !== previous.roadAlignments ||
		        visibleTilesChanged
		      ) {
		        busTrajectorySignature = nextBusTrajectorySignature;
		        syncSelectedBusTrajectory(scene, busTrajectoryNode, visibleState, busTrajectoryMaterial);
		      }
		
			      if (
		        state.buses !== previous.buses ||
		        state.routes !== previous.routes ||
		        state.roadAlignments !== previous.roadAlignments ||
		        visibleTilesChanged
		      ) {
		        syncBuses(scene, busesNode, visibleState, busModelTemplate, busMaterial, roofMaterial, glassMaterial, wheelMaterial, serviceMaterial);
		      }

			      if (
		        state.showShadows !== previous.showShadows ||
		        state.stops !== previous.stops ||
		        state.depots !== previous.depots ||
		        state.cities !== previous.cities ||
		        state.industries !== previous.industries ||
		        visibleTilesChanged
		      ) {
		        syncContactShadows(scene, contactShadowsNode, visibleState, contactShadowMaterial);
		      } else if (state.buses !== previous.buses) {
		        syncBusContactShadows(scene, contactShadowsNode, visibleState, contactShadowMaterial);
		      }

      if (state.busLocateRequest !== previous.busLocateRequest && state.busLocateRequest) {
        centerMainCameraOnBus(camera, visibleState, state.busLocateRequest.busId);
      }

	      if (
	        state.selectedTile !== previous.selectedTile ||
	        state.selectedTool !== previous.selectedTool ||
	        state.terraformBrushSize !== previous.terraformBrushSize ||
	        state.terraformIntensity !== previous.terraformIntensity ||
	        state.terrainUndoStack !== previous.terrainUndoStack ||
	        visibleTilesChanged
	      ) {
	        syncTerrainControls(
	          scene,
	          terrainControlsNode,
	          visibleState,
	          terrainUpMaterial,
	          terrainDownMaterial,
	          terrainUndoMaterial,
	          terrainGlyphMaterial,
	          terrainButtonFrameMaterial,
	          terrainSliderTrackMaterial,
	          terrainSliderKnobMaterial,
	          terrainBrushRingMaterial,
	        );
	        syncTerrainButtonLayout(camera, terrainControlsNode);
	      }
	
	      if (state.hoveredTile) {
	        hover.position = worldPositionOnTerrain(state.hoveredTile, visibleState.tiles, 0.15);
	        hover.isVisible = true;
	      } else {
	        hover.isVisible = false;
	      }
	
	      if (state.selectedTile && !state.selectedRoadAlignmentId) {
	        selection.position = worldPositionOnTerrain(state.selectedTile, visibleState.tiles, 0.18);
	        selection.isVisible = true;
      } else {
        selection.isVisible = false;
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      const amount = event.shiftKey ? 4 : 1.5;
      const target = camera.target.clone();

      if (event.key.toLowerCase() === "w") target.z -= amount;
      if (event.key.toLowerCase() === "s") target.z += amount;
      if (event.key.toLowerCase() === "a") target.x -= amount;
      if (event.key.toLowerCase() === "d") target.x += amount;

	      const bounds = mapBounds(useGameStore.getState().tiles);
	      target.x = Math.max(-bounds.width / 2, Math.min(bounds.width / 2, target.x));
	      target.z = Math.max(-bounds.height / 2, Math.min(bounds.height / 2, target.z));
      camera.setTarget(target);
    };

    const handleResize = () => engine.resize();
    const handleContextMenu = (event: MouseEvent) => event.preventDefault();

	    window.addEventListener("keydown", handleKeyDown);
	    window.addEventListener("resize", handleResize);
	    canvas.addEventListener("contextmenu", handleContextMenu);
	    canvas.addEventListener("wheel", handlePanelWheel, { passive: false, capture: true });
	    canvas.addEventListener("pointerdown", handlePanelPointerDown, { capture: true });
	    canvas.addEventListener("pointermove", handlePanelPointerMove, { capture: true });
	    canvas.addEventListener("pointerup", handlePanelPointerUp, { capture: true });

	    let lastTime = performance.now();
	    let lastFpsTime = lastTime;
	    let tickAccumulator = 0;
	    engine.runRenderLoop(() => {
	      const now = performance.now();
		      const deltaSeconds = (now - lastTime) / 1000;
		      lastTime = now;
		      tickAccumulator = Math.min(0.25, tickAccumulator + deltaSeconds);
		      if (tickAccumulator >= GAME_TICK_SECONDS) {
		        useGameStore.getState().tick(tickAccumulator);
		        tickAccumulator = 0;
		      }
		      const currentState = sceneState(useGameStore.getState());
	      if (currentState.busCameraFollowId) {
	        centerMainCameraOnBus(camera, currentState, currentState.busCameraFollowId);
	      }
	      syncCameraViewports(scene, camera, panelCameras, currentState);
	      for (const busId of panelCameraTargets.keys()) {
	        if (!panelCameras.has(busId)) {
	          panelCameraTargets.delete(busId);
	          panelCameraOffsets.delete(busId);
	        }
	      }
	      panelCameras.forEach((panelCamera, busId) => {
	        syncFollowBusPreviewCamera(
	          panelCamera,
	          currentState,
	          busId,
	          panelCameraOffsets.get(busId) ?? Vector3.Zero(),
	          panelCameraTargets,
	        );
	      });
		      syncTerrainButtonLayout(camera, terrainControlsNode);
		      scene.render();
		      if (now - lastFpsTime > 300) {
		        lastFpsTime = now;
		        setFps(Math.round(engine.getFps()));
		      }
		    });

    cleanup = () => {
      if (singleClickTimer) {
        window.clearTimeout(singleClickTimer);
      }
      attachGameCameraControls(camera);
      unsubscribe();
      scene.onPointerObservable.remove(pointerObserver);
	      window.removeEventListener("keydown", handleKeyDown);
	      window.removeEventListener("resize", handleResize);
	      canvas.removeEventListener("contextmenu", handleContextMenu);
	      canvas.removeEventListener("wheel", handlePanelWheel, { capture: true });
	      canvas.removeEventListener("pointerdown", handlePanelPointerDown, { capture: true });
	      canvas.removeEventListener("pointermove", handlePanelPointerMove, { capture: true });
	      canvas.removeEventListener("pointerup", handlePanelPointerUp, { capture: true });
	      engine.dispose();
	    };
    })();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

	  return (
	    <div className="relative h-full w-full">
	      <canvas ref={canvasRef} className="h-full w-full touch-none outline-none" />
	      <div className="pointer-events-none absolute bottom-2 right-2 z-50 rounded border border-black/10 bg-white/70 px-1.5 py-0.5 font-mono text-[10px] leading-none text-[#172018] shadow-sm backdrop-blur">
	        {fps} fps
	      </div>
	    </div>
	  );
}
