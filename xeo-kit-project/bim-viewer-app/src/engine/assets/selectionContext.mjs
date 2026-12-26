const valueText = (...values) => values.map((value) => String(value || '').toLowerCase()).join(' ');

export const classifyEditorSelection = ({ selectedObject = null, activeAsset = null, furnitureItem = null } = {}) => {
  if (activeAsset || furnitureItem) {
    const source = valueText(
      activeAsset?._assetMeta?.nativeSourceType,
      activeAsset?._assetMeta?.nativeSourceClass,
      activeAsset?._assetMeta?.assetType,
      furnitureItem?.assetCategory,
      furnitureItem?.category,
      furnitureItem?.type,
      furnitureItem?.name,
      activeAsset?.id,
    );
    if (/light|lamp|fixture|sconce/.test(source)) return 'light';
    if (/door/.test(source)) return 'door';
    if (/window/.test(source)) return 'window';
    if (/ceiling/.test(source)) return 'ceiling';
    return 'furniture';
  }

  const source = valueText(selectedObject?.type, selectedObject?.name, selectedObject?.category);
  if (/ceiling/.test(source)) return 'ceiling';
  if (/ifcslab|floor|slab|covering/.test(source)) return 'floor';
  if (/ifcwall|curtainwall|wall/.test(source)) return 'wall';
  if (/ifcdoor|door/.test(source)) return 'door';
  if (/ifcwindow|window/.test(source)) return 'window';
  if (/light|lamp|fixture/.test(source)) return 'light';
  return selectedObject ? 'structure' : 'none';
};

export const getSelectionContextCopy = (kind) => ({
  furniture: { label: 'Furniture', description: 'Move, rotate, resize and customise this item.' },
  floor: { label: 'Floor / slab', description: 'Choose a floor finish and inspect the surface.' },
  wall: { label: 'Wall', description: 'Choose a wall finish and select which face to update.' },
  door: { label: 'Door', description: 'Inspect the opening, finish and placement constraints.' },
  window: { label: 'Window', description: 'Inspect the opening, frame finish and placement constraints.' },
  ceiling: { label: 'Ceiling', description: 'Edit ceiling appearance and visibility.' },
  light: { label: 'Lighting', description: 'Adjust fixture power, brightness and appearance.' },
  structure: { label: 'Building element', description: 'Inspect this native IFC element and its properties.' },
  none: { label: 'No selection', description: 'Select an element to see relevant actions.' },
}[kind] || { label: 'Building element', description: 'Inspect this element.' });
