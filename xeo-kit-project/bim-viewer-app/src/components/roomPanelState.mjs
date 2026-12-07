/**
 * Resolve the right-panel workspace from the current selection state.
 * While multi-select is active, keep the room inventory visible so users can
 * continue selecting items. Once they finish, route to the inspector.
 */
export function resolveRoomPanelView({
  multiSelectMode = false,
  selectedObject = null,
  activeAsset = null,
  selectedElementsLength = 0,
} = {}) {
  if (multiSelectMode) return 'room';
  if (selectedObject || activeAsset || selectedElementsLength > 1) return 'selection';
  return 'room';
}
