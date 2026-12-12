import { getRoomBoundaryFingerprint } from '../../utils/roomBoundaryFingerprint.mjs';

/**
 * Decide whether a persisted room ceiling still belongs to the current
 * canonical Room Registry. Saved designs are retained in project state, but
 * geometry generated from an older room-analysis fingerprint must not be
 * rendered over a newly reconstructed floor plan.
 */
export function validateCeilingAgainstRoomRegistry(design, registry) {
  if (!design?.id) return { valid: false, reason: 'missing-design-id' };
  if (!registry) return { valid: true, reason: 'room-registry-not-loaded' };
  if (!registry.sourceFingerprint || !Array.isArray(registry.rooms)) {
    return { valid: false, reason: 'invalid-room-registry' };
  }

  const designRoomId = design.roomId == null ? '' : String(design.roomId);
  const designNavigationId = design.navigationRoomId == null ? '' : String(design.navigationRoomId);
  // Canonical room IDs are authoritative. An authored 2D room can share its
  // navigationRoomId with another authored room, so resolving only by that
  // alias can incorrectly validate an obsolete ceiling over the old IFC host.
  let room = designRoomId
    ? registry.rooms.find((candidate) => String(candidate?.id || '') === designRoomId)
    : null;

  if (!room && designRoomId) {
    const canonicalIds = new Set(registry.rooms.map((candidate) => String(candidate?.id || '')).filter(Boolean));
    const aliases = registry.rooms.filter((candidate) => (
      [candidate?.navigationRoomId, candidate?.id].some((id) => id && String(id) === designRoomId)
      && candidate?.navigationSource !== '2d-authored'
      && candidate?.source !== '2d-authored'
      && !['ifc-wall-loop', 'ifc-area-region'].includes(candidate?.metadata?.authoringMode)
    ));
    if (!canonicalIds.has(designRoomId) && aliases.length === 1) room = aliases[0];
  }

  if (!room && designNavigationId) {
    const aliases = registry.rooms.filter((candidate) => (
      [candidate?.id, candidate?.navigationRoomId].some((id) => id && String(id) === designNavigationId)
    ));
    if (aliases.length === 1 && aliases[0]?.navigationSource !== '2d-authored' && aliases[0]?.source !== '2d-authored') {
      room = aliases[0];
    }
  }
  if (!room) return { valid: false, reason: 'room-not-in-current-registry' };

  if (!design.sourceModelFingerprint || design.sourceModelFingerprint !== registry.sourceFingerprint) {
    return { valid: false, reason: 'stale-room-boundary-fingerprint', roomId: room.id };
  }

  const roomValidation = room.validation || {};
  const designValidation = design.analysis?.validation || {};
  if (roomValidation.selfIntersection === true || designValidation.selfIntersection === true) {
    return { valid: false, reason: 'self-intersecting-boundary', roomId: room.id };
  }
  if (roomValidation.overlapsOtherRooms === true || designValidation.overlapsOtherRooms === true) {
    return { valid: false, reason: 'overlapping-room-boundary', roomId: room.id };
  }

  const boundary = design.boundary || (Array.isArray(design.polygon) ? { outer: design.polygon, holes: [] } : null);
  const canonicalBoundary = room.geometry?.boundary || room.boundary;
  if (!Array.isArray(boundary?.outer) || boundary.outer.length < 3 || !Array.isArray(canonicalBoundary?.outer) || canonicalBoundary.outer.length < 3) {
    return { valid: false, reason: 'missing-room-boundary', roomId: room.id };
  }

  const currentBoundaryFingerprint = getRoomBoundaryFingerprint(canonicalBoundary);
  const savedBoundaryFingerprint = design.roomBoundaryFingerprint || getRoomBoundaryFingerprint(boundary);
  if (!currentBoundaryFingerprint || !savedBoundaryFingerprint || currentBoundaryFingerprint !== savedBoundaryFingerprint) {
    return { valid: false, reason: 'room-boundary-edited', roomId: room.id };
  }

  return { valid: true, reason: 'current-room-boundary', roomId: room.id };
}

/**
 * Return only ceiling designs that still correspond to the current room
 * registry. When analysis has not loaded yet, preserve legacy designs until
 * the canonical registry can make a safe decision.
 */
export function filterRenderableCeilingDesigns(designs, registry) {
  const items = Array.isArray(designs) ? designs : [];
  if (!registry) return items;
  return items.filter((design) => validateCeilingAgainstRoomRegistry(design, registry).valid);
}
