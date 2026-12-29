export function resolveRoomWorkspaceView({ isPlanView = false, selectedRoom = null } = {}) {
  if (isPlanView) return 'floor';
  return selectedRoom ? '3d' : 'floor';
}
