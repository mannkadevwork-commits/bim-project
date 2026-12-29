const finite = (value, fallback = NaN) => {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
};
const normalizeRing = (ring) => (Array.isArray(ring) ? ring : [])
    .map((point) => ({ x: finite(point?.x), z: finite(point?.z) }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.z));
const signedArea = (ring) => ring.reduce((area, point, index) => {
    const next = ring[(index + 1) % ring.length];
    return area + point.x * next.z - next.x * point.z;
}, 0) / 2;
const normalizePreviewElement = (element, floorY) => {
    const center = element?.center || element?.position || null;
    const size = element?.size || element?.dimensions || null;
    if (!center || !size)
        return null;
    const category = String(element?.category || element?.type || element?.kind || '').toLowerCase();
    if (/wall|slab|floor|ceiling|door|window|opening|column|beam/.test(category))
        return null;
    const x = finite(center.x);
    const z = finite(center.z);
    const width = Math.abs(finite(size.x));
    const depth = Math.abs(finite(size.z));
    const height = Math.abs(finite(size.y));
    if (![x, z, width, depth, height].every(Number.isFinite) || width < 0.08 || depth < 0.08 || height < 0.08)
        return null;
    return {
        id: String(element?.id || element?.globalId || element?.name || `${x}-${z}`),
        name: String(element?.name || category || 'Object'),
        category,
        center: { x, y: finite(center.y, floorY + height / 2), z },
        size: { x: width, y: height, z: depth },
        color: typeof element?.color === 'string' ? element.color : null,
    };
};
const normalizeOpening = (opening) => {
    const center = opening?.center || opening?.position || null;
    if (!center)
        return null;
    const x = finite(center.x);
    const y = finite(center.y);
    const z = finite(center.z);
    const width = Math.abs(finite(opening?.width ?? opening?.size?.x));
    const height = Math.abs(finite(opening?.height ?? opening?.size?.y));
    if (![x, y, z, width, height].every(Number.isFinite) || width < 0.15 || height < 0.15)
        return null;
    return {
        id: String(opening?.id || `${x}-${y}-${z}`),
        type: String(opening?.type || opening?.kind || 'opening').toLowerCase(),
        center: { x, y, z },
        width,
        height,
        wallAngle: finite(opening?.wallAngle, 0),
    };
};
export const buildRoomMiniPreviewGeometry = (room, previewCameraPosition = null) => {
    const outer = normalizeRing(room?.boundary?.outer || room?.geometry?.boundary?.outer);
    if (outer.length < 3)
        return null;
    const holes = (Array.isArray(room?.boundary?.holes) ? room.boundary.holes : [])
        .map(normalizeRing)
        .filter((ring) => ring.length >= 3);
    const minX = Math.min(...outer.map((point) => point.x));
    const maxX = Math.max(...outer.map((point) => point.x));
    const minZ = Math.min(...outer.map((point) => point.z));
    const maxZ = Math.max(...outer.map((point) => point.z));
    const spanX = Math.max(maxX - minX, 0.25);
    const spanZ = Math.max(maxZ - minZ, 0.25);
    const span = Math.max(spanX, spanZ, 0.5);
    const center = { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 };
    const floorY = finite(room?.floorY, 0);
    const requestedCeilingY = finite(room?.recommendedCeilingY, floorY + 2.8);
    const requestedHeight = requestedCeilingY - floorY;
    const wallHeight = requestedHeight >= 1.8 && requestedHeight <= 6.5 ? requestedHeight : 2.8;
    const camera = previewCameraPosition && Number.isFinite(finite(previewCameraPosition.x)) && Number.isFinite(finite(previewCameraPosition.z))
        ? { x: finite(previewCameraPosition.x), z: finite(previewCameraPosition.z) }
        : { x: center.x + span * 1.2, z: center.z + span * 1.35 };
    const isCounterClockwise = signedArea(outer) >= 0;
    const walls = outer.map((a, index) => {
        const b = outer[(index + 1) % outer.length];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        const midpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        const outward = isCounterClockwise
            ? { x: dz / Math.max(length, 1e-8), z: -dx / Math.max(length, 1e-8) }
            : { x: -dz / Math.max(length, 1e-8), z: dx / Math.max(length, 1e-8) };
        const toCamera = { x: camera.x - midpoint.x, z: camera.z - midpoint.z };
        const cameraDistance = Math.max(Math.hypot(toCamera.x, toCamera.z), 1e-8);
        return {
            id: `wall-${index}`,
            sourceGlobalId: String(room?.boundaryWallGlobalIds?.[index] || room?.physicalRoomContext?.boundaryWallGlobalIds?.[index] || ''),
            a,
            b,
            midpoint,
            dx,
            dz,
            length,
            angle: -Math.atan2(dz, dx),
            hidden: (outward.x * toCamera.x + outward.z * toCamera.z) / cameraDistance > 0.16,
        };
    }).filter((wall) => wall.length > 0.08);
    if (walls.filter((wall) => !wall.hidden).length < Math.min(2, walls.length)) {
        walls.slice().sort((left, right) => {
            const leftDistance = Math.hypot(camera.x - left.midpoint.x, camera.z - left.midpoint.z);
            const rightDistance = Math.hypot(camera.x - right.midpoint.x, camera.z - right.midpoint.z);
            return rightDistance - leftDistance;
        }).slice(0, Math.min(2, walls.length)).forEach((wall) => { wall.hidden = false; });
    }
    const elementSource = Array.isArray(room?.previewElements)
        ? room.previewElements
        : Array.isArray(room?.elements)
            ? room.elements
            : [];
    const elements = elementSource.map((element) => normalizePreviewElement(element, floorY)).filter(Boolean);
    const openingSource = [
        ...(Array.isArray(room?.previewOpenings) ? room.previewOpenings : []),
        ...(Array.isArray(room?.windows) ? room.windows : []),
        ...(Array.isArray(room?.doors) ? room.doors : []),
    ];
    const openings = openingSource.map(normalizeOpening).filter(Boolean);
    return {
        outer,
        holes,
        bounds: { minX, maxX, minZ, maxZ },
        center,
        floorY,
        wallHeight,
        span,
        walls,
        elements,
        openings,
    };
};
