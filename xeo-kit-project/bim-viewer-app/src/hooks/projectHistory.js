/**
 * HCI Project History helpers.
 *
 * History is intentionally kept in-memory for the active editor session. The
 * authored project itself remains persisted through the existing project sync
 * pipeline, while history stays bounded so large BIM states never balloon
 * localStorage or the server payload.
 */
export const HISTORY_LIMIT = 60;
export const HISTORY_COALESCE_MS = 650;

export const isUiEventOrDomElement = (value) => {
  if (!value || typeof value !== 'object') return false;
  const tagName = String(value.tagName || value.nodeName || '').toUpperCase();
  if (tagName && (value.nodeType === 1 || value.ownerDocument || value.addEventListener)) return true;
  if (value.nodeType === 1 && typeof value.cloneNode === 'function') return true;
  if (typeof value.preventDefault === 'function' || typeof value.stopPropagation === 'function') return true;
  if (value.nativeEvent && typeof value.nativeEvent === 'object') return true;
  return false;
};

/** Ignore accidental React click/key events passed directly as save arguments. */
export const containsUiEventOrDomElement = (value, seen = new WeakSet()) => {
  if (!value || typeof value !== 'object') return false;
  if (isUiEventOrDomElement(value)) return true;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) return value.some((item) => containsUiEventOrDomElement(item, seen));
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return true;
  return Object.values(value).some((item) => containsUiEventOrDomElement(item, seen));
};

export const resolveProjectStateSaveArgument = (candidate, currentState) => {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return currentState;
  const prototype = Object.getPrototypeOf(candidate);
  if (prototype !== Object.prototype && prototype !== null) return currentState;
  if (containsUiEventOrDomElement(candidate)) return currentState;
  try { JSON.stringify(candidate); } catch { return currentState; }
  return candidate;
};

export const cloneProjectState = (value) => {
  if (value == null) return value;
  if (containsUiEventOrDomElement(value)) {
    throw new TypeError('A browser DOM element or UI event was found inside project state. Save handlers must be invoked without forwarding the click event.');
  }
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch {}
  }
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (error) {
    throw new TypeError(`Project state is not serializable: ${error?.message || String(error)}`);
  }
};

export const projectStatesEqual = (a, b) => {
  try { return JSON.stringify(a) === JSON.stringify(b); }
  catch { return false; }
};

export const createInitialProjectState = () => ({
  materials: {},
  furniture: [],
  structural_edits: {},
  ceiling_hidden_entity_ids: [],
  ceilingDesigns: [],
  ceilings: [],
  roomProperties: {},
  sketchDocument: {
    schemaVersion: 1,
    coordinateSystem: 'hci-y-up-xz-horizontal',
    units: 'metre',
    revision: 0,
    levels: [],
    walls: [],
    openings: [],
    rooms: [],
    updatedAt: null,
  },
  // Versioned coordinate-frame metadata. Identity is the safe default;
  // legacy scene_calibration remains readable during migration.
  sceneFrame: {
    schemaVersion: 1,
    revision: 0,
    modelToScene: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    geometryScaleAppliedToIfc: false,
    sourceLengthUnit: 'unknown',
  },
  scene_calibration: { scaleFactor: { x: 1, y: 1, z: 1 } },
});
