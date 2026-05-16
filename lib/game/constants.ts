export const TILE_SIZE = 1;
export const MAP_WIDTH = 64;
export const MAP_HEIGHT = 64;
export const WORLD_SIZE_PRESETS = {
  small: { width: 64, height: 64, label: "Small" },
  medium: { width: 96, height: 96, label: "Medium" },
  big: { width: 128, height: 128, label: "Big" },
} as const;
export const DEFAULT_WORLD_SEED = "first-expedition";
export const MIN_TERRAIN_HEIGHT = -80;
export const MAX_TERRAIN_HEIGHT = 80;
export const TERRAFORM_STEP = 6;
export const WATER_LEVEL = -2;
export const STARTING_MONEY = 12000;
export const BUS_CAPACITY = 12;
export const BUS_SPEED_TILES_PER_SECOND = 1.85;
export const PASSENGER_SPAWN_SECONDS = 3;
export const PASSENGERS_PER_SPAWN = 2;
export const DELIVERY_REWARD = 85;
export const ROAD_EARTHWORK_LIMIT = 20;

export const COSTS = {
  ROAD_PER_TILE: 80,
  BUS_STOP: 450,
  BUS_DEPOT: 2200,
  BUS: 400,
};
