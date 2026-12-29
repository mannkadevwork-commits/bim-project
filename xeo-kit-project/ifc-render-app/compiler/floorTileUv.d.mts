export type FloorTileRepeat = [number, number];
export type Bounds6 = [number, number, number, number, number, number];
export type FloorTileLayoutSettings = {
  layout?: 'grid' | 'brick' | 'herringbone';
  tileSizeMm?: { width?: number; length?: number };
  groutWidthMm?: number;
  groutColor?: string;
  brickOffset?: number;
  uvRotation?: number;
  alignment?: 'center' | 'corner' | 'custom';
  originMm?: { x?: number; z?: number };
  tilePatternTextureSrc?: string | null;
  tilePatternSourceTextureSrc?: string | null;
  tilePatternLayoutKey?: string | null;
};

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
  floorTileSettings?: FloorTileLayoutSettings | null,
): Float32Array;

export function getIfcTextureBaseColorFactor(rgb?: [number, number, number]): [number, number, number];

export function getFloorTileUvPatternPeriod(settings?: FloorTileLayoutSettings): { width: number; length: number; rows: number; columns: number };

export function getFloorTileUvSettingsKey(settings?: Record<string, unknown>): string;
