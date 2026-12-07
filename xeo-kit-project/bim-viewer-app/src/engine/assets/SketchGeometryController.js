import { Mesh } from '@xeokit/xeokit-sdk/src/viewer/scene/mesh/Mesh.js';
import { Node } from '@xeokit/xeokit-sdk/src/viewer/scene/nodes/Node.js';
import { ReadableGeometry } from '@xeokit/xeokit-sdk/src/viewer/scene/geometry/ReadableGeometry.js';
import { PhongMaterial } from '@xeokit/xeokit-sdk/src/viewer/scene/materials/PhongMaterial.js';
import { buildSketchRoomGeometry } from './sketchGeometry.mjs';
import { buildParametricWallGeometry, buildParametricWallEdgeGeometry } from '../../utils/parametricWallGeometry.mjs';
import { getParametricWallsForScene } from '../../utils/parametricFloorPlan.mjs';

const safeId = (value) => String(value || 'room').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 88) || 'room';

const geometrySignature = (room, elevationY) => JSON.stringify({
  boundary: room?.boundary?.outer || [],
  levelId: room?.levelId || null,
  elevationY,
  wallHeight: room?.wallHeight,
  wallThickness: room?.wallThickness,
  floorThickness: room?.floorThickness,
  generateGeometry: room?.generateGeometry,
  geometryMode: room?.geometryMode,
  displayStyle: room?.displayStyle,
});

export const createSketchGeometryController = (viewer) => {
  const scene = viewer?.scene;
  const entries = new Map();
  const wallEntries = new Map();
  if (!scene) {
    return {
      sync: () => ({ generatedRooms: 0, wallSegments: 0, generatedWalls: 0, errors: [] }),
      setVisible: () => {},
      destroy: () => {},
    };
  }

  const destroyEntry = (entry) => {
    if (!entry) return;
    [entry.wallMesh, entry.floorMesh].filter(Boolean).forEach((mesh) => {
      try { entry.root?.removeChild?.(mesh); } catch (_) {}
      try { mesh.destroy?.(); } catch (_) {}
    });
    try { entry.root?.destroy?.(); } catch (_) {}
    [entry.wallGeometry, entry.floorGeometry].filter(Boolean).forEach((geometry) => {
      try { geometry.destroy?.(); } catch (_) {}
    });
    [entry.wallMaterial, entry.floorMaterial].filter(Boolean).forEach((material) => {
      try { material.destroy?.(); } catch (_) {}
    });
  };

  const createEntry = (room, elevationY) => {
    const floorOnly = room?.geometryMode === 'floor-only';
    // Room-region overlays sit just above the imported floor to avoid z-fighting.
    const geometryElevationY = floorOnly ? elevationY + 0.025 : elevationY;
    const data = buildSketchRoomGeometry(room, geometryElevationY);
    const id = `hci_sketch_room_${safeId(room.id)}`;
    const roomStyle = room?.displayStyle;
    let root = null;
    let floorGeometry = null;
    let wallGeometry = null;
    let floorMaterial = null;
    let wallMaterial = null;
    let floorMesh = null;
    let wallMesh = null;
    try {
      root = new Node(scene, {
        id: `${id}_model`,
        isModel: true,
        visible: true,
        pickable: false,
        collidable: false,
        clippable: false,
      });
      floorGeometry = new ReadableGeometry(scene, {
        primitive: 'triangles',
        positions: data.floor.positions,
        normals: data.floor.normals,
        uv: data.floor.uv,
        indices: data.floor.indices,
      });
      if (!floorOnly) {
        wallGeometry = new ReadableGeometry(scene, {
          primitive: 'triangles',
          positions: data.walls.positions,
          normals: data.walls.normals,
          uv: data.walls.uv,
          indices: data.walls.indices,
        });
      }
      const floorDiffuse = Array.isArray(roomStyle?.diffuse) ? roomStyle.diffuse : [0.66, 0.67, 0.69];
      const wallDiffuse = Array.isArray(roomStyle?.diffuse) ? roomStyle.diffuse : [0.71, 0.73, 0.76];
      floorMaterial = new PhongMaterial(scene, {
        diffuse: floorDiffuse,
        ambient: [0.24, 0.24, 0.24],
        specular: [0.025, 0.025, 0.025],
        emissive: [0, 0, 0],
        reflectivity: 0,
        shininess: 3,
        backfaces: true,
        alpha: floorOnly ? Math.min(0.46, Number(roomStyle?.alpha) || 0.42) : (Number(roomStyle?.alpha) || 1),
        alphaMode: floorOnly ? 'blend' : 'opaque',
      });
      if (!floorOnly) {
        wallMaterial = new PhongMaterial(scene, {
          diffuse: wallDiffuse,
          ambient: [0.22, 0.22, 0.22],
          specular: [0.025, 0.025, 0.025],
          emissive: [0, 0, 0],
          reflectivity: 0,
          shininess: 4,
          backfaces: true,
          alpha: Number(roomStyle?.alpha) || 1,
          alphaMode: 'opaque',
        });
      }
      floorMesh = new Mesh(scene, {
        id: `${id}_floor`,
        parent: root,
        isObject: true,
        geometry: floorGeometry,
        material: floorMaterial,
        pickable: false,
        collidable: false,
        clippable: false,
        culled: false,
        visible: true,
        castsShadow: true,
        receivesShadow: true,
      });
      if (!floorOnly) {
        wallMesh = new Mesh(scene, {
          id: `${id}_walls`,
          parent: root,
          isObject: true,
          geometry: wallGeometry,
          material: wallMaterial,
          pickable: false,
          collidable: false,
          clippable: false,
          culled: false,
          visible: true,
          castsShadow: true,
          receivesShadow: true,
        });
      }
      const metadata = {
        roomId: String(room.id),
        levelId: String(room.levelId || 'level_0'),
        componentKind: 'generated-sketch-room',
        source: 'manual-sketch',
        geometryMode: floorOnly ? 'floor-only' : 'floor-and-walls',
        areaM2: data.areaM2,
        wallSegmentCount: data.wallSegmentCount,
        elevationY: data.elevationY,
        wallHeight: data.wallHeight,
        wallThickness: data.wallThickness,
        floorThickness: data.floorThickness,
      };
      root._hciSketchGeometry = { ...metadata, componentKind: 'generated-sketch-room-model' };
      floorMesh._hciSketchGeometry = { ...metadata, componentKind: 'generated-sketch-floor' };
      wallMesh._hciSketchGeometry = { ...metadata, componentKind: 'generated-sketch-walls' };
      if (scene.models?.[root.id] !== root || scene.objects?.[floorMesh.id] !== floorMesh || (!floorOnly && scene.objects?.[wallMesh.id] !== wallMesh)) {
        throw new Error(`Xeokit did not register generated geometry for room ${room.id}.`);
      }
      return {
        roomId: String(room.id), root, floorMesh, wallMesh, floorGeometry, wallGeometry,
        floorMaterial, wallMaterial, signature: geometrySignature(room, elevationY),
        wallSegmentCount: floorOnly ? 0 : data.wallSegmentCount,
      };
    } catch (error) {
      destroyEntry({ root, floorMesh, wallMesh, floorGeometry, wallGeometry, floorMaterial, wallMaterial });
      throw error;
    }
  };

  const destroyWallEntry = (entry) => {
    if (!entry) return;
    [entry.edgeMesh, entry.mesh].filter(Boolean).forEach((mesh) => { try { entry.root?.removeChild?.(mesh); } catch (_) {} try { mesh.destroy?.(); } catch (_) {} });
    try { entry.root?.destroy?.(); } catch (_) {}
    [entry.edgeGeometry, entry.geometry].filter(Boolean).forEach((geometry) => { try { geometry.destroy?.(); } catch (_) {} });
    [entry.edgeMaterial, entry.material].filter(Boolean).forEach((material) => { try { material.destroy?.(); } catch (_) {} });
  };

  const createWallEntry = (wall, elevationY, openings) => {
    const data = buildParametricWallGeometry(wall, elevationY, openings);
    const id = `hci_parametric_wall_${safeId(wall.id)}`;
    let root = null;
    let geometry = null;
    let material = null;
    let mesh = null;
    let edgeGeometry = null;
    let edgeMaterial = null;
    let edgeMesh = null;
    try {
      root = new Node(scene, {
        id: `${id}_model`, isModel: true, visible: true,
        pickable: false, collidable: false, clippable: false,
      });
      geometry = new ReadableGeometry(scene, {
        primitive: 'triangles',
        positions: data.positions,
        normals: data.normals,
        uv: data.uv,
        indices: data.indices,
      });
      const exterior = wall.wallType === 'exterior' || wall.wallType === 'structural';
      const displayDiffuse = Array.isArray(wall.displayStyle?.diffuse) ? wall.displayStyle.diffuse : null;
      // Use source IFC colour whenever available. IFCs without explicit styles
      // use a slightly muted plaster finish rather than an over-bright white.
      material = new PhongMaterial(scene, {
        diffuse: displayDiffuse || (exterior ? [0.64, 0.66, 0.68] : [0.67, 0.68, 0.67]),
        // IFC-imported walls in this viewer are matte plaster-like surfaces.
        // Explicit ambient/specular values prevent the default Phong response
        // from washing newly generated walls toward white.
        ambient: [0.22, 0.22, 0.22],
        specular: [0.025, 0.025, 0.025],
        emissive: [0, 0, 0],
        reflectivity: 0,
        shininess: 4,
        backfaces: true,
        alpha: Number.isFinite(Number(wall.displayStyle?.alpha)) ? Number(wall.displayStyle.alpha) : 1,
        alphaMode: 'opaque',
      });
      mesh = new Mesh(scene, {
        id: `${id}_mesh`, parent: root, isObject: true,
        geometry, material, pickable: false, collidable: false,
        clippable: false, culled: false, visible: true,
        castsShadow: true, receivesShadow: true,
      });
      const edgeData = buildParametricWallEdgeGeometry(wall, elevationY);
      edgeGeometry = new ReadableGeometry(scene, { primitive: 'lines', positions: edgeData.positions });
      edgeMaterial = new PhongMaterial(scene, {
        diffuse: [0.22, 0.25, 0.29], ambient: [0.12, 0.12, 0.12],
        specular: [0, 0, 0], emissive: [0, 0, 0], shininess: 1,
        backfaces: true, alpha: 0.9, alphaMode: 'opaque', lineWidth: 1.2,
      });
      edgeMesh = new Mesh(scene, {
        id: `${id}_edges`, parent: root, isObject: true,
        geometry: edgeGeometry, material: edgeMaterial, pickable: false,
        collidable: false, clippable: false, culled: false, visible: true,
        castsShadow: false, receivesShadow: false,
      });
      const metadata = {
        wallId: String(wall.id),
        levelId: String(wall.levelId || 'level_0'),
        componentKind: 'parametric-sketch-wall',
        source: wall.source === 'ifc' ? 'ifc-parametric-override' : 'manual-sketch',
        sourceGlobalId: wall.sourceGlobalId || null,
        sourceExpressId: wall.sourceExpressId || null,
        wallType: wall.wallType || 'interior',
        wallLength: data.length,
        wallHeight: wall.height,
        wallThickness: wall.thickness,
        openingCount: data.openingCount,
        bounds: data.bounds,
      };
      root._hciParametricWall = { ...metadata, componentKind: 'parametric-sketch-wall-model' };
      mesh._hciParametricWall = metadata;
      edgeMesh._hciParametricWall = { ...metadata, componentKind: 'parametric-sketch-wall-edges' };
      if (scene.models?.[root.id] !== root || scene.objects?.[mesh.id] !== mesh || scene.objects?.[edgeMesh.id] !== edgeMesh) {
        throw new Error(`Xeokit did not register parametric wall ${wall.id}.`);
      }
      return { wallId: String(wall.id), root, mesh, geometry, material, edgeMesh, edgeGeometry, edgeMaterial, signature: null, triangleCount: data.triangleCount };
    } catch (error) {
      destroyWallEntry({ root, mesh, geometry, material, edgeMesh, edgeGeometry, edgeMaterial });
      throw error;
    }
  };

  const sync = (sketchDocument) => {
    const rooms = Array.isArray(sketchDocument?.rooms) ? sketchDocument.rooms : [];
    const walls = Array.isArray(sketchDocument?.walls) ? sketchDocument.walls : [];
    const openings = Array.isArray(sketchDocument?.openings) ? sketchDocument.openings : [];
    const levels = new Map((Array.isArray(sketchDocument?.levels) ? sketchDocument.levels : [])
      .map((level) => [String(level.id), Number(level.elevationY) || 0]));
    const generatedRooms = rooms.filter((room) => (
      room?.source === 'manual' && room.generateGeometry !== false
        && Array.isArray(room?.boundary?.outer) && room.boundary.outer.length >= 3
    ));
    const expectedIds = new Set(generatedRooms.map((room) => String(room.id)));
    let wallSegments = 0;
    const errors = [];

    for (const [roomId, entry] of entries.entries()) {
      if (!expectedIds.has(roomId)) {
        destroyEntry(entry);
        entries.delete(roomId);
      }
    }

    generatedRooms.forEach((room) => {
      const roomId = String(room.id);
      const elevationY = levels.get(String(room.levelId)) ?? 0;
      const signature = geometrySignature(room, elevationY);
      const existing = entries.get(roomId);
      if (existing?.signature === signature) {
        wallSegments += existing.wallSegmentCount;
        return;
      }
      if (existing) {
        destroyEntry(existing);
        entries.delete(roomId);
      }
      try {
        const entry = createEntry(room, elevationY);
        entries.set(roomId, entry);
        wallSegments += entry.wallSegmentCount;
      } catch (error) {
        errors.push({ roomId, message: error?.message || String(error) });
        console.warn(`[SketchGeometry] Could not generate 3D geometry for room ${roomId}:`, error);
      }
    });

    // Parametric walls are independent authored objects. They are reconciled
    // separately from legacy room-perimeter meshes so room editing cannot
    // overwrite or duplicate the new wall model.
    const generatedWalls = getParametricWallsForScene(walls);
    const expectedWallIds = new Set(generatedWalls.map((wall) => String(wall.id)));
    let wallTriangles = 0;
    for (const [wallId, entry] of wallEntries.entries()) {
      if (!expectedWallIds.has(wallId)) {
        destroyWallEntry(entry);
        wallEntries.delete(wallId);
      }
    }
    generatedWalls.forEach((wall) => {
      const wallId = String(wall.id);
      const elevationY = levels.get(String(wall.levelId)) ?? 0;
      const hostedOpenings = openings.filter((opening) => String(opening.hostWallId) === wallId);
      const signature = JSON.stringify({ wall, elevationY, openings: hostedOpenings });
      const existing = wallEntries.get(wallId);
      if (existing?.signature === signature) {
        wallTriangles += existing.triangleCount;
        return;
      }
      if (existing) {
        destroyWallEntry(existing);
        wallEntries.delete(wallId);
      }
      try {
        const entry = createWallEntry(wall, elevationY, hostedOpenings);
        entry.signature = signature;
        wallEntries.set(wallId, entry);
        wallTriangles += entry.triangleCount;
      } catch (error) {
        errors.push({ wallId, message: error?.message || String(error) });
        console.warn(`[SketchGeometry] Could not generate 3D geometry for wall ${wallId}:`, error);
      }
    });

    return { generatedRooms: entries.size, wallSegments, generatedWalls: wallEntries.size, wallTriangles, errors };
  };

  return {
    sync,
    setVisible(visible) {
      entries.forEach((entry) => { entry.root.visible = !!visible; });
      wallEntries.forEach((entry) => { entry.root.visible = !!visible; });
    },
    destroy() {
      entries.forEach(destroyEntry);
      entries.clear();
      wallEntries.forEach(destroyWallEntry);
      wallEntries.clear();
    },
  };
};
