const finiteVector = (value) => {
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) return null;
  const vector = Array.from(value).slice(0, 3).map(Number);
  return vector.length === 3 && vector.every(Number.isFinite) ? vector : null;
};

const normalizeVector = (vector, fallback) => {
  const source = finiteVector(vector) || fallback;
  const length = Math.hypot(...source);
  return length > 1e-8 ? source.map((value) => value / length) : fallback;
};

export const normalizeEditorCameraPose = (source) => {
  if (!source || typeof source !== 'object') return null;
  const eye = finiteVector(source.eye);
  const look = finiteVector(source.look || source.target);
  if (!eye || !look) return null;

  const distance = Math.hypot(...eye.map((value, index) => value - look[index]));
  if (!Number.isFinite(distance) || distance < 0.05 || distance > 100000) return null;

  const up = normalizeVector(source.up, [0, 1, 0]);
  const requestedFov = Number(source.fov);
  const fov = Number.isFinite(requestedFov) ? Math.max(30, Math.min(100, requestedFov)) : 74;
  const roomId = typeof source.roomId === 'string' ? source.roomId.slice(0, 180) : null;
  const roomLabel = typeof source.roomLabel === 'string' ? source.roomLabel.slice(0, 180) : null;

  return {
    version: 1,
    eye,
    look,
    up,
    fov,
    projection: source.projection === 'ortho' ? 'ortho' : 'perspective',
    roomId,
    roomLabel,
  };
};

export const parseEditorCameraPose = (search = '') => {
  try {
    const params = new URLSearchParams(String(search || ''));
    const raw = params.get('editorCamera');
    if (!raw || raw.length > 12000) return null;
    return normalizeEditorCameraPose(JSON.parse(raw));
  } catch (_) {
    return null;
  }
};

export const isEditorCameraPoseWithinBounds = (pose, bounds, paddingFactor = 2.5) => {
  const normalized = normalizeEditorCameraPose(pose);
  if (!normalized || !Array.isArray(bounds) || bounds.length < 6) return false;
  const values = bounds.slice(0, 6).map(Number);
  if (!values.every(Number.isFinite)) return false;
  const spans = [values[3] - values[0], values[4] - values[1], values[5] - values[2]];
  const padding = Math.max(1, Math.hypot(...spans) * Math.max(0.5, Math.min(5, paddingFactor)));
  return [normalized.eye, normalized.look].every((point) => point.every((value, axis) => (
    value >= values[axis] - padding && value <= values[axis + 3] + padding
  )));
};
