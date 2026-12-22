/**
 * Room footprint overlays are a convenience for selecting room context, not
 * physical model surfaces. Keep them out of normal face-picking so native IFC
 * floors/slabs remain available to the material and tile workflow.
 */
export const isRoomSelectionPickModeEnabled = (value) => value === true;

/** Normalize IFC type labels that may arrive as IfcSlab, IFC_SLAB, or Ifc Slab. */
export const isIFCFloorSurfaceType = (value) => {
  const normalized = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
  return /ifc(?:slab|floor|covering)/.test(normalized);
};
