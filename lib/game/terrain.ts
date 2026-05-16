import {
  DEFAULT_WORLD_SEED,
  WORLD_SIZE_PRESETS,
  MAX_TERRAIN_HEIGHT,
  MIN_TERRAIN_HEIGHT,
  WATER_LEVEL,
} from "@/lib/game/constants";
import type { Tile, TileType, WorldBounds } from "@/lib/game/types";

function hash(seed: string) {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    value ^= seed.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function valueNoise(seed: number, x: number, y: number) {
  let n = Math.imul(x + seed * 374761393, 668265263) ^ Math.imul(y + seed * 1442695041, 2246822519);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(seed: number, x: number, y: number, scale: number) {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const tx = sx - x0;
  const ty = sy - y0;
  const fadeX = tx * tx * (3 - 2 * tx);
  const fadeY = ty * ty * (3 - 2 * ty);
  const a = valueNoise(seed, x0, y0);
  const b = valueNoise(seed, x0 + 1, y0);
  const c = valueNoise(seed, x0, y0 + 1);
  const d = valueNoise(seed, x0 + 1, y0 + 1);
  const top = a + (b - a) * fadeX;
  const bottom = c + (d - c) * fadeX;
  return top + (bottom - top) * fadeY;
}

function riverDistance(seed: number, bounds: WorldBounds, x: number, y: number) {
  const bend =
    Math.sin((y / bounds.height) * Math.PI * 2.2 + (seed % 997) * 0.01) * bounds.width * 0.08 +
    Math.sin((y / bounds.height) * Math.PI * 5.1 + (seed % 431) * 0.015) * bounds.width * 0.025;
  const riverX = bounds.width * (0.24 + ((seed % 17) / 100)) + bend;
  return Math.abs(x - riverX);
}

function lakeDepth(seed: number, bounds: WorldBounds, x: number, y: number) {
  const lakeX = bounds.width * (0.68 + ((seed % 13) - 6) * 0.006);
  const lakeY = bounds.height * (0.28 + ((seed % 19) - 9) * 0.006);
  const radius = Math.max(5, Math.min(bounds.width, bounds.height) * 0.09);
  const distance = Math.hypot(x - lakeX, y - lakeY);
  return Math.max(0, 1 - distance / radius);
}

function terrainHeight(seed: number, bounds: WorldBounds, x: number, y: number) {
  const starterPlain =
    x > bounds.width * 0.2 && x < bounds.width * 0.8 && y > bounds.height * 0.2 && y < bounds.height * 0.8;
  const sizeScale = Math.max(1, Math.min(bounds.width, bounds.height) / WORLD_SIZE_PRESETS.small.width);
  const continent =
    smoothNoise(seed, x, y, 22 * sizeScale) * 0.44 +
    smoothNoise(seed + 11, x, y, 9 * sizeScale) * 0.32 +
    smoothNoise(seed + 29, x, y, 4 * sizeScale) * 0.24;
  const ridges =
    Math.abs(smoothNoise(seed + 47, x, y, 12 * sizeScale) - smoothNoise(seed + 83, x, y, 5 * sizeScale)) * 2 - 0.65;
  const foothills = smoothNoise(seed + 131, x, y, 6 * sizeScale) - 0.48;
  const edgeFalloff = Math.min(x, y, bounds.width - 1 - x, bounds.height - 1 - y) / 8;
  const riverCut = Math.max(0, 1 - riverDistance(seed, bounds, x, y) / (1.4 + sizeScale * 0.7));
  const lakeCut = lakeDepth(seed, bounds, x, y);
  const mountainBoost = smoothNoise(seed + 211, x, y, 30 * sizeScale) > 0.62 ? ridges * 7 * sizeScale : 0;
  const shaped =
    continent * 9 +
    ridges * 8 +
    foothills * 4 +
    mountainBoost -
    riverCut * 5 -
    lakeCut * 9 +
    Math.min(0, edgeFalloff) -
    (edgeFalloff < 1 ? 2.4 : 0);
  const height = starterPlain ? Math.max(WATER_LEVEL + 1, Math.round(shaped * 0.82 + 1.2)) : Math.round(shaped);
  return Math.max(MIN_TERRAIN_HEIGHT, Math.min(MAX_TERRAIN_HEIGHT, height));
}

export function tileTypeFromHeight(height: number): TileType {
  return height <= WATER_LEVEL ? "water" : "grass";
}

export function createInitialTiles(seedText = DEFAULT_WORLD_SEED, bounds: WorldBounds = WORLD_SIZE_PRESETS.small): Tile[][] {
  const seed = hash(seedText);
  return Array.from({ length: bounds.height }, (_, y) =>
    Array.from({ length: bounds.width }, (_, x) => {
      const height = terrainHeight(seed, bounds, x, y);

      return {
        x,
        y,
        height,
        type: tileTypeFromHeight(height),
        road: false,
      };
    }),
  );
}
