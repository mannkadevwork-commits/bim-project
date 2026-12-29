/**
 * Normalize the placement payload returned by Xeokit's wall/ceiling surface
 * pick before handing it to the project asset loader. Keeping this mapping in
 * a pure helper makes click-to-place and drag/drop use the same attachment
 * contract and prevents a surfaceHost payload being mistaken for a position.
 */
export function resolveMountedAssetPlacement(asset, placement) {
  if (!asset || !placement || !Array.isArray(placement.position) || placement.position.length < 3) {
    return null;
  }

  const position = placement.position.slice(0, 3).map(Number);
  if (!position.every(Number.isFinite)) return null;
  const rotation = Array.isArray(placement.rotation) && placement.rotation.length >= 3
    ? placement.rotation.slice(0, 3).map((value) => Number(value) || 0)
    : [0, 0, 0];

  if (placement.wallHost && typeof placement.wallHost === 'object') {
    return {
      asset: {
        ...asset,
        wallHost: placement.wallHost,
        placementSurface: 'wall',
        mountingSurface: 'wall',
        wallPlacementKind: asset.wallPlacementKind === 'opening' ? 'opening' : 'surface',
        pivotMode: 'center',
      },
      position,
      rotation,
      hostType: 'wall',
    };
  }

  if (placement.surfaceHost && typeof placement.surfaceHost === 'object') {
    return {
      asset: {
        ...asset,
        surfaceHost: placement.surfaceHost,
        placementSurface: 'surface',
        mountingSurface: 'ceiling',
        mountingType: 'surface',
        pivotMode: 'center',
      },
      position,
      rotation,
      hostType: 'ceiling',
    };
  }

  return null;
}
