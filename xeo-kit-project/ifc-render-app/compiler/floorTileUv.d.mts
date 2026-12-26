export type FloorTileRepeat = [number, number];
export type Bounds6 = [number, number, number, number, number, number];

export function normalizeFloorTileUvSettings(
  repeat?: FloorTileRepeat,
  uvRotation?: number,
): { repeat: FloorTileRepeat; uvRotation: number };

export function mapFloorTileUv(
  u: number,
  v: number,
  repeat?: FloorTileRepeat,
  rotationDeg?: number,
): [number, number];

export function getBoundsFromPositions(positions: ArrayLike<number>): Bounds6 | null;

export function buildFaceProjectedSurfaceUVs(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  projectionBounds?: ArrayLike<number> | null,
  repeat?: FloorTileRepeat,
  uvRotation?: number,
): Float32Array;

export function getIfcTextureBaseColorFactor(rgb?: [number, number, number]): [number, number, number];
