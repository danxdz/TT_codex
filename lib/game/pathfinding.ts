import type { Coord, Tile } from "@/lib/game/types";

function key(coord: Coord) {
  return `${coord.x},${coord.y}`;
}

function heuristic(a: Coord, b: Coord) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function neighbors(coord: Coord, tiles: Tile[][]) {
  const candidates = [
    { x: coord.x + 1, y: coord.y },
    { x: coord.x - 1, y: coord.y },
    { x: coord.x, y: coord.y + 1 },
    { x: coord.x, y: coord.y - 1 },
  ];

  return candidates.filter((candidate) => tiles[candidate.y]?.[candidate.x]?.road);
}

export function findRoadPath(tiles: Tile[][], start: Coord, goal: Coord): Coord[] | null {
  if (!tiles[start.y]?.[start.x]?.road || !tiles[goal.y]?.[goal.x]?.road) {
    return null;
  }

  const open = new Set<string>([key(start)]);
  const cameFrom = new Map<string, string>();
  const coords = new Map<string, Coord>([[key(start), start]]);
  const gScore = new Map<string, number>([[key(start), 0]]);
  const fScore = new Map<string, number>([[key(start), heuristic(start, goal)]]);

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

    if (current.x === goal.x && current.y === goal.y) {
      const path: Coord[] = [current];
      let walkKey = currentKey;

      while (cameFrom.has(walkKey)) {
        walkKey = cameFrom.get(walkKey)!;
        path.unshift(coords.get(walkKey)!);
      }

      return path;
    }

    open.delete(currentKey);

    for (const neighbor of neighbors(current, tiles)) {
      const neighborKey = key(neighbor);
      coords.set(neighborKey, neighbor);
      const tentativeScore = (gScore.get(currentKey) ?? Number.POSITIVE_INFINITY) + 1;

      if (tentativeScore < (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(neighborKey, currentKey);
        gScore.set(neighborKey, tentativeScore);
        fScore.set(neighborKey, tentativeScore + heuristic(neighbor, goal));
        open.add(neighborKey);
      }
    }
  }

  return null;
}
