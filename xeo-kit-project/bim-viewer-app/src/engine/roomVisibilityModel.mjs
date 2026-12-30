const uniqueIds = (values) => [...new Set((Array.isArray(values) ? values : [])
  .map((value) => String(value ?? '').trim())
  .filter(Boolean))];

export function enrichRoomForVisibility(room) {
  if (!room?.id) return null;
  const physical = room.physicalRoomContext || {};
  return {
    ...room,
    boundaryWallGlobalIds: uniqueIds([
      ...(room.boundaryWallGlobalIds || []),
      ...(room.boundaryWallIds || []),
      ...(physical.boundaryWallGlobalIds || []),
      ...(physical.boundaryWallIds || []),
    ]),
    elements: [
      ...(Array.isArray(room.elements) ? room.elements : []),
      ...(Array.isArray(physical.elements) ? physical.elements : []),
    ],
    semanticSpaces: [
      ...(Array.isArray(room.semanticSpaces) ? room.semanticSpaces : []),
      ...(Array.isArray(physical.semanticSpaces) ? physical.semanticSpaces : []),
    ],
  };
}
