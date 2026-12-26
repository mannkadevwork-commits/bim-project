import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { Box, Rotate3D } from 'lucide-react';
import { buildRoomMiniPreviewGeometry } from '../engine/roomMiniPreviewGeometry.mjs';

const disposeObject = (object) => {
  object?.traverse?.((child) => {
    child.geometry?.dispose?.();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    materials.forEach((material) => material?.dispose?.());
  });
};

const buildFloorShape = (model) => {
  const { outer, center } = model;
  const shape = new THREE.Shape();
  outer.forEach((point, index) => {
    const x = point.x - center.x;
    const y = -(point.z - center.z);
    if (index === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  return shape;
};

export const RoomMini3DPreview = ({
  room,
  cameraPose,
  isDarkMode = true,
  interactive = false,
  onOrbitCamera,
}) => {
  const hostRef = useRef(null);
  const rendererRef = useRef(null);
  const sceneRef = useRef(null);
  const previewCameraRef = useRef(null);
  const modelGroupRef = useRef(null);
  const cameraMarkerRef = useRef(null);
  const pointerRef = useRef(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
    } catch (error) {
      return undefined;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(isDarkMode ? 0x0b1423 : 0xf1f5f9, 1);
    renderer.domElement.className = 'block h-full w-full';
    renderer.domElement.style.touchAction = 'none';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const previewCamera = new THREE.PerspectiveCamera(38, 1, 0.05, 10000);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8795a7, 2.1));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
    keyLight.position.set(6, 10, 7);
    scene.add(keyLight);

    const group = new THREE.Group();
    scene.add(group);
    const marker = new THREE.Group();
    const markerBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.20, 0.11, 0.14),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.45, metalness: 0.08 }),
    );
    const markerArrow = new THREE.Mesh(
      new THREE.ConeGeometry(0.09, 0.30, 5),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.42, metalness: 0.05 }),
    );
    markerArrow.rotation.x = Math.PI / 2;
    markerArrow.position.z = 0.20;
    marker.add(markerBody, markerArrow);
    group.add(marker);

    rendererRef.current = renderer;
    sceneRef.current = scene;
    previewCameraRef.current = previewCamera;
    modelGroupRef.current = group;
    cameraMarkerRef.current = marker;

    const resize = () => {
      if (!host.isConnected) return;
      const width = Math.max(80, host.clientWidth || 280);
      const height = Math.max(80, host.clientHeight || 176);
      renderer.setSize(width, height, false);
      previewCamera.aspect = width / height;
      previewCamera.updateProjectionMatrix();
      renderer.render(scene, previewCamera);
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(host);
    resize();

    const render = () => renderer.render(scene, previewCamera);
    render();

    return () => {
      observer?.disconnect();
      disposeObject(group);
      renderer.dispose();
      renderer.domElement.remove();
      rendererRef.current = null;
      sceneRef.current = null;
      previewCameraRef.current = null;
      modelGroupRef.current = null;
      cameraMarkerRef.current = null;
    };
  }, [isDarkMode]);

  useEffect(() => {
    const scene = sceneRef.current;
    const group = modelGroupRef.current;
    const camera = previewCameraRef.current;
    if (!scene || !group || !camera) return;
    // Preserve the camera marker while rebuilding only the room shell.
    const marker = cameraMarkerRef.current;
    [...group.children].forEach((child) => {
      if (child === marker) return;
      group.remove(child);
      disposeObject(child);
    });
    if (marker && marker.parent !== group) group.add(marker);

    const model = buildRoomMiniPreviewGeometry(room);
    if (!model) { rendererRef.current?.render(sceneRef.current, camera); return; }

    const { center, floorY, span, wallHeight, walls } = model;
    const floorShape = buildFloorShape(model);
    const floorGeometry = new THREE.ShapeGeometry(floorShape, 2);
    floorGeometry.rotateX(-Math.PI / 2);
    floorGeometry.translate(0, floorY, 0);
    const floorMaterial = new THREE.MeshStandardMaterial({
      color: isDarkMode ? 0x8795a7 : 0xd8e0e9,
      roughness: 0.92,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const floor = new THREE.Mesh(floorGeometry, floorMaterial);
    floor.receiveShadow = false;
    group.add(floor);

    const wallMaterial = new THREE.MeshStandardMaterial({
      color: isDarkMode ? 0xe2e8f0 : 0xf8fafc,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const edgeMaterial = new THREE.LineBasicMaterial({ color: isDarkMode ? 0x64748b : 0x94a3b8 });
    const thickness = Math.max(0.055, Math.min(0.14, span * 0.014));
    walls.filter((wall) => !wall.hidden).forEach((wall) => {
      const geometry = new THREE.BoxGeometry(wall.length, wallHeight, thickness);
      const mesh = new THREE.Mesh(geometry, wallMaterial.clone());
      mesh.position.set(wall.midpoint.x - center.x, floorY + wallHeight / 2, wall.midpoint.z - center.z);
      mesh.rotation.y = wall.angle;
      group.add(mesh);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMaterial.clone());
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      group.add(edges);
    });

    const gridSize = Math.max(span * 2.8, 4);
    const grid = new THREE.GridHelper(gridSize, Math.max(8, Math.min(24, Math.round(gridSize * 2))), 0x64748b, 0x64748b);
    grid.position.y = floorY - 0.012;
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMaterials.forEach((material) => {
      material.transparent = true;
      material.opacity = isDarkMode ? 0.22 : 0.28;
    });
    group.add(grid);

    const cameraDistance = span * 2.45;
    camera.position.set(cameraDistance * 0.95, wallHeight * 1.12 + cameraDistance * 0.28, cameraDistance * 1.05);
    camera.lookAt(0, floorY + wallHeight * 0.42, 0);
    camera.near = Math.max(0.02, span * 0.002);
    camera.far = span * 25 + wallHeight * 8;
    camera.updateProjectionMatrix();
    rendererRef.current?.render(sceneRef.current, camera);
  }, [room, isDarkMode]);

  useEffect(() => {
    const marker = cameraMarkerRef.current;
    const model = buildRoomMiniPreviewGeometry(room);
    if (!marker || !model || !cameraPose?.eye || !cameraPose?.look) return;
    const eyeX = Number(cameraPose.eye[0]);
    const eyeZ = Number(cameraPose.eye[2]);
    const dx = Number(cameraPose.look[0]) - eyeX;
    const dz = Number(cameraPose.look[2]) - eyeZ;
    if (![eyeX, eyeZ, dx, dz].every(Number.isFinite)) return;
    const minX = model.bounds.minX - model.span * 0.25;
    const maxX = model.bounds.maxX + model.span * 0.25;
    const minZ = model.bounds.minZ - model.span * 0.25;
    const maxZ = model.bounds.maxZ + model.span * 0.25;
    marker.position.set(
      THREE.MathUtils.clamp(eyeX, minX, maxX) - model.center.x,
      model.floorY + 0.13,
      THREE.MathUtils.clamp(eyeZ, minZ, maxZ) - model.center.z,
    );
    marker.rotation.y = Math.atan2(dx, dz);
    rendererRef.current?.render(sceneRef.current, previewCameraRef.current);
  }, [room, cameraPose]);

  const handlePointerDown = (event) => {
    if (!interactive || !onOrbitCamera) return;
    event.preventDefault();
    pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch (error) { /* optional */ }
  };

  const handlePointerMove = (event) => {
    if (!pointerRef.current || pointerRef.current.id !== event.pointerId) return;
    const deltaX = event.clientX - pointerRef.current.x;
    const deltaY = event.clientY - pointerRef.current.y;
    pointerRef.current = { ...pointerRef.current, x: event.clientX, y: event.clientY };
    if (Math.abs(deltaX) + Math.abs(deltaY) > 0) onOrbitCamera?.({ deltaX, deltaY });
  };

  const handlePointerUp = (event) => {
    pointerRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    } catch (error) { /* already released */ }
  };

  const model = buildRoomMiniPreviewGeometry(room);
  return (
    <div className="relative h-full w-full overflow-hidden rounded-lg">
      <div
        ref={hostRef}
        className="absolute inset-0"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onLostPointerCapture={handlePointerUp}
        style={{ cursor: interactive ? 'grab' : 'default' }}
        aria-label="3D room preview"
      />
      <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md border border-slate-500/30 bg-slate-950/60 px-1.5 py-1 text-[8px] font-bold text-slate-100 backdrop-blur">
        <Box className="h-3 w-3 text-sky-300" /> 3D ROOM VIEW
      </div>
      {interactive ? (
        <div className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-slate-950/65 px-1.5 py-1 text-[8px] text-slate-100 backdrop-blur">
          <Rotate3D className="h-3 w-3 text-sky-300" /> Drag to orbit main camera
        </div>
      ) : (
        <div className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-slate-950/65 px-1.5 py-1 text-[8px] text-slate-100 backdrop-blur">Preview only · switch to 3D to orbit</div>
      )}
      {!model && <div className="absolute inset-0 flex items-center justify-center text-[10px] text-slate-400">Room geometry unavailable</div>}
    </div>
  );
};

export default RoomMini3DPreview;
