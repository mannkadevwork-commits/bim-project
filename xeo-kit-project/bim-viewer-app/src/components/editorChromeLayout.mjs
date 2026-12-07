/**
 * Calculates the usable 3D-canvas gutters for floating editor chrome.
 * Side panels are overlays around the viewport, so toolbars must be centred
 * within the remaining canvas rather than the entire browser window.
 */
export function getEditorChromeInsets({
  leftPanelOpen = false,
  rightPanelOpen = false,
  maxView = false,
  leftPanelWidth = 320,
  rightPanelWidth = 340,
  gutter = 16,
} = {}) {
  const safeGutter = Math.max(8, Number(gutter) || 16);
  if (maxView) return { left: safeGutter, right: safeGutter };

  return {
    left: leftPanelOpen ? Math.max(safeGutter, Number(leftPanelWidth) + safeGutter) : safeGutter,
    right: rightPanelOpen ? Math.max(safeGutter, Number(rightPanelWidth) + safeGutter) : safeGutter,
  };
}
