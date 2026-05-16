import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outPath = join(root, "public", "models", "bus.glb");

const materials = [
  { name: "body-blue", color: [0.05, 0.18, 0.72, 1] },
  { name: "roof-cream", color: [0.96, 0.9, 0.72, 1] },
  { name: "glass", color: [0.38, 0.78, 0.96, 1] },
  { name: "wheel", color: [0.02, 0.025, 0.03, 1] },
  { name: "lamp", color: [1, 0.78, 0.18, 1] },
];

const primitives = materials.map(() => ({
  positions: [],
  normals: [],
  indices: [],
  min: [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
  max: [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY],
}));

function pushVertex(primitive, position, normal) {
  const index = primitive.positions.length / 3;
  primitive.positions.push(...position);
  primitive.normals.push(...normal);
  primitive.min = primitive.min.map((value, axis) => Math.min(value, position[axis]));
  primitive.max = primitive.max.map((value, axis) => Math.max(value, position[axis]));
  return index;
}

function addFace(primitive, corners, normal) {
  const base = primitive.positions.length / 3;
  corners.forEach((corner) => pushVertex(primitive, corner, normal));
  primitive.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

function addBox(materialIndex, center, size) {
  const primitive = primitives[materialIndex];
  const [cx, cy, cz] = center;
  const [sx, sy, sz] = size.map((value) => value / 2);
  const x0 = cx - sx;
  const x1 = cx + sx;
  const y0 = cy - sy;
  const y1 = cy + sy;
  const z0 = cz - sz;
  const z1 = cz + sz;

  addFace(primitive, [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]);
  addFace(primitive, [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]);
  addFace(primitive, [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0]);
  addFace(primitive, [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0]);
  addFace(primitive, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0]);
  addFace(primitive, [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]);
}

// Body, roof, windows, wheels, and small front lamps. Units are Babylon world units.
addBox(0, [0, 0.12, 0], [0.28, 0.17, 0.58]);
addBox(1, [0, 0.225, -0.02], [0.22, 0.055, 0.38]);
addBox(2, [0, 0.155, 0.302], [0.19, 0.07, 0.018]);
addBox(2, [-0.146, 0.155, -0.12], [0.018, 0.07, 0.14]);
addBox(2, [-0.146, 0.155, 0.08], [0.018, 0.07, 0.14]);
addBox(2, [0.146, 0.155, -0.12], [0.018, 0.07, 0.14]);
addBox(2, [0.146, 0.155, 0.08], [0.018, 0.07, 0.14]);
for (const x of [-0.145, 0.145]) {
  for (const z of [-0.205, 0.195]) {
    addBox(3, [x, 0.045, z], [0.052, 0.085, 0.1]);
  }
}
addBox(4, [-0.07, 0.09, 0.303], [0.045, 0.035, 0.018]);
addBox(4, [0.07, 0.09, 0.303], [0.045, 0.035, 0.018]);

const bufferParts = [];
const bufferViews = [];
const accessors = [];

function alignBuffer() {
  const length = bufferParts.reduce((total, part) => total + part.length, 0);
  const padding = (4 - (length % 4)) % 4;
  if (padding > 0) {
    bufferParts.push(Buffer.alloc(padding));
  }
}

function pushBuffer(data, target) {
  alignBuffer();
  const byteOffset = bufferParts.reduce((total, part) => total + part.length, 0);
  const buffer = Buffer.from(data.buffer);
  bufferParts.push(buffer);
  const viewIndex = bufferViews.length;
  bufferViews.push({ buffer: 0, byteOffset, byteLength: buffer.length, target });
  return viewIndex;
}

function pushAccessor(data, componentType, type, count, target, min, max) {
  const view = pushBuffer(data, target);
  const accessor = { bufferView: view, byteOffset: 0, componentType, count, type };
  if (min && max) {
    accessor.min = min;
    accessor.max = max;
  }
  accessors.push(accessor);
  return accessors.length - 1;
}

const meshPrimitives = primitives
  .map((primitive, materialIndex) => {
    if (primitive.indices.length === 0) {
      return null;
    }

    const positionAccessor = pushAccessor(
      new Float32Array(primitive.positions),
      5126,
      "VEC3",
      primitive.positions.length / 3,
      34962,
      primitive.min,
      primitive.max,
    );
    const normalAccessor = pushAccessor(new Float32Array(primitive.normals), 5126, "VEC3", primitive.normals.length / 3, 34962);
    const indexAccessor = pushAccessor(new Uint16Array(primitive.indices), 5123, "SCALAR", primitive.indices.length, 34963);

    return {
      attributes: { POSITION: positionAccessor, NORMAL: normalAccessor },
      indices: indexAccessor,
      material: materialIndex,
    };
  })
  .filter(Boolean);

alignBuffer();
const binary = Buffer.concat(bufferParts);
const gltf = {
  asset: { version: "2.0", generator: "TT_codex local bus generator" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ name: "low-poly-bus", mesh: 0 }],
  meshes: [{ name: "low-poly-bus", primitives: meshPrimitives }],
  materials: materials.map((material) => ({
    name: material.name,
    pbrMetallicRoughness: {
      baseColorFactor: material.color,
      metallicFactor: 0,
      roughnessFactor: 0.88,
    },
  })),
  buffers: [{ byteLength: binary.length }],
  bufferViews,
  accessors,
};

const json = Buffer.from(JSON.stringify(gltf));
const jsonPadding = (4 - (json.length % 4)) % 4;
const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPadding, 0x20)]);
const binPadding = (4 - (binary.length % 4)) % 4;
const binChunk = Buffer.concat([binary, Buffer.alloc(binPadding)]);
const totalLength = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLength, 8);
const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonChunk.length, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4);
const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binChunk.length, 0);
binHeader.writeUInt32LE(0x004e4942, 4);

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]));
console.log(`Wrote ${outPath}`);
