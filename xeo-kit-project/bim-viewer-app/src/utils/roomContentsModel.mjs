const asText = (...values) => values
  .filter((value) => value != null && value !== '')
  .map((value) => String(value))
  .join(' ')
  .toLowerCase();

export const ROOM_CONTENT_FILTERS = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'openings', label: 'Doors & windows' },
  { id: 'structure', label: 'Structure' },
  { id: 'lighting', label: 'Lighting' },
  { id: 'fixtures', label: 'Fixtures' },
  { id: 'other', label: 'Other' },
]);

export function classifyRoomContent(item, source = 'asset') {
  const type = asText(item?.ifcType, item?.type, item?.predefinedType);
  const declaredCategory = asText(item?.assetCategory, item?.catalogCategory, item?.category);
  const identity = asText(
    item?.assetCategory,
    item?.catalogCategory,
    item?.category,
    item?.name,
    item?.fileName,
    item?.fileType,
    item?.file_type,
    type,
  );

  if (/ifcdoor|ifcwindow|\bdoor\b|\bwindow\b|opening/.test(identity)) return 'openings';
  if (/ifcwall|ifcslab|ifccolumn|ifcbeam|ifcstair|ifcroof|ifcplate|ifcmember/.test(type)
    || /^(structure|structural|walls?|slabs?|columns?|beams?|stairs?|roofs?)$/.test(declaredCategory)) return 'structure';
  if (/light|lamp|luminaire|lighting|sconce/.test(identity)) return 'lighting';
  if (/toilet|wc\b|sink|basin|shower|bathtub|bath\b|faucet|tap\b|sanitary|urinal/.test(identity)) return 'fixtures';
  if (/furniture|bed|sofa|couch|chair|stool|table|desk|wardrobe|cabinet|dresser|shelf|shelves|bookcase|nightstand|sideboard|recliner|armchair/.test(identity)) return 'furniture';
  if (source === 'native' && /ifcfurnishingelement|ifcfurniture|ifcdistributionelement|ifcflowterminal/.test(type)) return 'furniture';
  return 'other';
}

export function buildRoomContentItems(roomFurniture = [], nativeModelElements = []) {
  const assets = Array.isArray(roomFurniture) ? roomFurniture : [];
  const nativeElements = Array.isArray(nativeModelElements) ? nativeModelElements : [];
  const isolatedNativeSourceIds = new Set(assets.map((item) => String(item?.nativeSourceId || '')).filter(Boolean));
  const output = [];

  for (const item of assets) {
    const id = String(item?.instanceId || '');
    if (!id) continue;
    const category = classifyRoomContent(item, 'asset');
    const protectedItem = Boolean(
      item.doorHostWallId || item.windowHostWallId || item.isNativeIsolation || item.nativeSourceId
      || category === 'openings' || category === 'structure',
    );
    output.push({
      key: `asset:${id}`,
      id,
      kind: 'asset',
      category,
      name: String(item.name || 'Unnamed item'),
      detail: [item.assetCategory || item.catalogCategory || category, item.fileType || item.file_type || '3D asset'].filter(Boolean).join(' · '),
      sourceItem: item,
      protectedItem,
      canDelete: !protectedItem,
      canReplace: !protectedItem,
      selection: { kind: 'asset', id },
    });
  }

  for (const element of nativeElements) {
    const id = String(element?.globalId || element?.id || '');
    if (!id || isolatedNativeSourceIds.has(id)) continue;
    const category = classifyRoomContent(element, 'native');
    const ifcType = String(element.ifcType || element.type || 'IFC element');
    const canDelete = ['furniture', 'fixtures', 'lighting'].includes(category);
    output.push({
      key: `native:${id}`,
      id,
      kind: 'native',
      category,
      name: String(element.name || `IFC ${ifcType.replace(/^Ifc/i, '')}`),
      detail: `${ifcType.replace(/^IFC/i, 'IFC ')}${element.expressId != null ? ` · #${element.expressId}` : ''}`,
      sourceItem: element,
      protectedItem: !canDelete,
      canDelete,
      canReplace: false,
      selection: { kind: 'native', id },
    });
  }

  return output.sort((a, b) => {
    const order = ROOM_CONTENT_FILTERS.findIndex((filter) => filter.id === a.category)
      - ROOM_CONTENT_FILTERS.findIndex((filter) => filter.id === b.category);
    return order || a.name.localeCompare(b.name);
  });
}

export function filterRoomContentItems(items = [], { category = 'all', query = '' } = {}) {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (!normalizedQuery) return true;
    return `${item.name || ''} ${item.detail || ''} ${item.category || ''}`.toLowerCase().includes(normalizedQuery);
  });
}

export function getRoomContentSelectionSummary(items = [], selectedIds = []) {
  const selected = new Set((Array.isArray(selectedIds) ? selectedIds : []).map(String));
  const rows = (Array.isArray(items) ? items : []).filter((item) => selected.has(String(item.id)));
  return {
    count: rows.length,
    rows,
    allRoomItems: rows.length === selected.size,
    canDelete: rows.length > 0 && rows.length === selected.size && rows.every((item) => item.canDelete),
  };
}
