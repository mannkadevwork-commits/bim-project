export type FloorTilePattern = 'grid' | 'brick' | 'herringbone';
export type FloorTileAlignment = 'center' | 'corner' | 'custom';
export type FloorTileBounds6 = [number, number, number, number, number, number];
export type FloorTileSettings = {
  version?: number;
  layout?: FloorTilePattern;
  pattern?: FloorTilePattern;
  tileSizeMm?: { width?: number; length?: number };
  groutWidthMm?: number;
  groutColor?: string;
  brickOffset?: number;
  uvRotation?: number;
  repeat?: [number, number];
  alignment?: FloorTileAlignment;
  originMm?: { x?: number; z?: number };
  tilePatternTextureSrc?: string | null;
  tilePatternSourceTextureSrc?: string | null;
  tilePatternLayoutKey?: string | null;
};

export type FloorTile = {
  id: string;
  column: number;
  row: number;
  x: number;
  z: number;
  width: number;
  depth: number;
  rotation: number;
  center: { x: number; z: number };
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  corners: Array<{ x: number; z: number }>;
};

export function normalizeFloorTileSettings(settings?: FloorTileSettings): Required<Pick<FloorTileSettings, 'version' | 'layout' | 'tileSizeMm' | 'groutWidthMm' | 'groutColor' | 'brickOffset' | 'uvRotation' | 'repeat' | 'alignment' | 'originMm'>> & Pick<FloorTileSettings, 'tilePatternTextureSrc' | 'tilePatternSourceTextureSrc' | 'tilePatternLayoutKey'>;
export function getFloorTileSettingsKey(settings?: FloorTileSettings): string;
export function isFloorTilePatternCurrent(settings?: FloorTileSettings, sourceTextureSrc?: string | null): boolean;
export function getFloorTilePatternPeriodMm(settings?: FloorTileSettings): { width: number; length: number; rows: number; columns: number };
export function getFloorTileRepeatForBounds(bounds: ArrayLike<number> | null, settings?: FloorTileSettings): [number, number];
export function buildFloorTileLayout(bounds: ArrayLike<number> | { minX: number; minZ: number; maxX: number; maxZ: number }, settings?: FloorTileSettings, options?: { maxTiles?: number }): {
  version: number;
  layout: FloorTilePattern;
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  origin: { x: number; z: number };
  settings: ReturnType<typeof normalizeFloorTileSettings>;
  periodMeters: { width: number; length: number };
  tileCount: number;
  truncated: boolean;
  warnings: string[];
  estimatedCoverage: number;
  tiles: FloorTile[];
};
export function mapFloorTileWorldUv(x: number, z: number, bounds: ArrayLike<number> | { minX: number; minZ: number; maxX: number; maxZ: number }, settings?: FloorTileSettings): [number, number];
export function buildFloorTilePatternSvg(textureDataUri: string, settings?: FloorTileSettings, maxDimension?: number): {
  svg: string;
  width: number;
  height: number;
  periodMm: { width: number; length: number; rows: number; columns: number };
  settings: ReturnType<typeof normalizeFloorTileSettings>;
};
