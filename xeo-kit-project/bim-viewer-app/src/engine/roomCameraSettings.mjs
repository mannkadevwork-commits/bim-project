export const ROOM_CAMERA_ANGLE_PRESETS = [
  { id: 'auto', label: 'Smart', shortLabel: 'Auto' },
  { id: 'front', label: 'Front', shortLabel: 'Front' },
  { id: 'right', label: 'Right', shortLabel: 'Right' },
  { id: 'back', label: 'Back', shortLabel: 'Back' },
  { id: 'left', label: 'Left', shortLabel: 'Left' },
  { id: 'front-left', label: 'Front left', shortLabel: 'Front ↖' },
  { id: 'front-right', label: 'Front right', shortLabel: 'Front ↗' },
  { id: 'back-left', label: 'Back left', shortLabel: 'Back ↙' },
  { id: 'back-right', label: 'Back right', shortLabel: 'Back ↘' },
];

export const DEFAULT_ROOM_CAMERA_SETTINGS = Object.freeze({
  eyeHeight: 1.45,
  viewPreset: 'auto',
});

const clamp = (value, minimum, maximum, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(maximum, Math.max(minimum, number)) : fallback;
};

export function normalizeRoomCameraSettings(value = {}) {
  const preset = ROOM_CAMERA_ANGLE_PRESETS.some((item) => item.id === value?.viewPreset)
    ? value.viewPreset
    : DEFAULT_ROOM_CAMERA_SETTINGS.viewPreset;
  return {
    eyeHeight: Math.round(clamp(value?.eyeHeight, 1.1, 1.8, DEFAULT_ROOM_CAMERA_SETTINGS.eyeHeight) * 100) / 100,
    viewPreset: preset,
  };
}

export function getRoomCameraEyeHeightLabel(value) {
  const settings = normalizeRoomCameraSettings({ eyeHeight: value });
  return `${Math.round(settings.eyeHeight * 100)} cm`;
}
