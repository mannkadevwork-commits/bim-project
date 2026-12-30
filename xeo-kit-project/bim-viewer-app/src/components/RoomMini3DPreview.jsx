import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { Box, Camera, Rotate3D, Settings2 } from 'lucide-react';
import { buildRoomMiniPreviewGeometry } from '../engine/roomMiniPreviewGeometry.mjs';
import { resolveMiniPreviewTextureSource, resolveRoomMiniPreviewMaterials } from '../engine/roomMiniPreviewMaterials.mjs';
import { API_BASE_URL } from '../engine/utils/constants';
import { isFloorTilePatternCurrent, mapFloorTileWorldUv, normalizeFloorTileSettings } from '../../../shared/floorTileLayout.mjs';
const disposeMaterial = (material) => {
    if (!material)
        return;
    Object.values(material).forEach((value) => {
        if (value?.isTexture) {
            try {
                value.dispose();
            }
            catch (_) { }
        }
    });
    try {
        material.dispose();
    }
    catch (_) { }
};
const disposeObject = (object) => {
    object.traverse((child) => {
        if (child.geometry)
            child.geometry.dispose();
        if (Array.isArray(child.material))
            child.material.forEach(disposeMaterial);
        else if (child.material)
            disposeMaterial(child.material);
    });
};
const createRingShape = (outer, holes, center) => {
    const toLocal = (point) => [point.x - center.x, -(point.z - center.z)];
    const shape = new THREE.Shape();
    outer.forEach((point, index) => {
        const [x, y] = toLocal(point);
        if (index === 0)
            shape.moveTo(x, y);
        else
            shape.lineTo(x, y);
    });
    shape.closePath();
    holes.forEach((ring) => {
        const path = new THREE.Path();
        ring.forEach((point, index) => {
            const [x, y] = toLocal(point);
            if (index === 0)
                path.moveTo(x, y);
            else
                path.lineTo(x, y);
        });
        path.closePath();
        shape.holes.push(path);
    });
    return shape;
};
const resolveUrl = (source) => {
    const value = String(source || '').trim();
    if (!value)
        return '';
    if (/^(https?:|data:|blob:)/i.test(value))
        return value;
    return `${API_BASE_URL.replace(/\/$/, '')}/${value.replace(/^\/+/, '')}`;
};
const materialColor = (definition, fallback) => {
    if (typeof definition?.color === 'string' && /^#[0-9a-f]{6}$/i.test(definition.color))
        return new THREE.Color(definition.color);
    if (Array.isArray(definition?.rgb) && definition.rgb.length >= 3) {
        return new THREE.Color().setRGB(THREE.MathUtils.clamp(Number(definition.rgb[0]) || 0, 0, 1), THREE.MathUtils.clamp(Number(definition.rgb[1]) || 0, 0, 1), THREE.MathUtils.clamp(Number(definition.rgb[2]) || 0, 0, 1));
    }
    return new THREE.Color(fallback);
};
const setPreviewMap = (material, definition, repeat, renderer, onUpdate) => {
    const source = resolveMiniPreviewTextureSource(definition, 'wall');
    if (!source)
        return null;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const texture = loader.load(resolveUrl(source), () => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(Math.max(0.05, Number(repeat?.[0]) || 1), Math.max(0.05, Number(repeat?.[1]) || 1));
        texture.anisotropy = Math.min(4, renderer?.capabilities?.getMaxAnisotropy?.() || 1);
        material.color.set(0xffffff);
        material.map = texture;
        material.needsUpdate = true;
        console.info('[RoomMiniPreview] Wall texture loaded.', { source: resolveUrl(source), width: texture.image?.naturalWidth || texture.image?.width || 0, height: texture.image?.naturalHeight || texture.image?.height || 0 });
        onUpdate?.();
    }, undefined, (error) => console.warn('[RoomMiniPreview] Wall texture could not be loaded.', resolveUrl(source), error));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(Math.max(0.05, Number(repeat?.[0]) || 1), Math.max(0.05, Number(repeat?.[1]) || 1));
    material.map = texture;
    return texture;
};
const getFloorSettings = (definition) => {
    if (!definition)
        return null;
    const settingsSource = definition.floorTileSettings || definition;
    const settings = normalizeFloorTileSettings(settingsSource);
    const source = definition.sourceTextureSrc || definition.texture?.sourceSrc || definition.texture?.src || definition.textureSrc || null;
    const pattern = definition.tilePatternTextureSrc || settingsSource.tilePatternTextureSrc || null;
    const patternSource = definition.tilePatternSourceTextureSrc || settingsSource.tilePatternSourceTextureSrc || null;
    const layoutKey = definition.tilePatternLayoutKey || settingsSource.tilePatternLayoutKey || null;
    const complete = Boolean(pattern && patternSource && source && patternSource === source && layoutKey);
    return complete && isFloorTilePatternCurrent({ ...settings, tilePatternTextureSrc: pattern, tilePatternSourceTextureSrc: patternSource, tilePatternLayoutKey: layoutKey }, source)
        ? { ...settings, tilePatternTextureSrc: pattern, tilePatternSourceTextureSrc: patternSource, tilePatternLayoutKey: layoutKey, sourceTextureSrc: source }
        : null;
};
const makeRoomFloor = (model, definition, isDarkMode, renderer, onTextureUpdate) => {
    const geometry = new THREE.ShapeGeometry(createRingShape(model.outer, model.holes, model.center), 4);
    geometry.rotateX(-Math.PI / 2);
    const bounds = [model.bounds.minX, model.floorY, model.bounds.minZ, model.bounds.maxX, model.floorY, model.bounds.maxZ];
    const settings = getFloorSettings(definition);
    const repeats = Array.isArray(definition?.repeat) ? definition.repeat : definition?.texture?.repeat || [2, 2];
    const positions = geometry.attributes.position;
    const uvs = new Float32Array(positions.count * 2);
    const width = Math.max(model.bounds.maxX - model.bounds.minX, 0.001);
    const depth = Math.max(model.bounds.maxZ - model.bounds.minZ, 0.001);
    for (let index = 0; index < positions.count; index += 1) {
        const worldX = positions.getX(index) + model.center.x;
        const worldZ = positions.getZ(index) + model.center.z;
        const uv = settings
            ? mapFloorTileWorldUv(worldX, worldZ, bounds, settings)
            : [
                ((worldX - model.bounds.minX) / width) * Math.max(0.05, Number(repeats[0]) || 1),
                ((worldZ - model.bounds.minZ) / depth) * Math.max(0.05, Number(repeats[1]) || 1),
            ];
        uvs[index * 2] = uv[0];
        uvs[index * 2 + 1] = uv[1];
    }
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    const material = new THREE.MeshStandardMaterial({
        color: materialColor(definition, isDarkMode ? 0xc9b99f : 0xd8cbb8),
        roughness: THREE.MathUtils.clamp(Number(definition?.roughness ?? 0.88), 0.15, 1),
        metalness: THREE.MathUtils.clamp(Number(definition?.metallic ?? 0), 0, 1),
        side: THREE.DoubleSide,
    });
    const textureSource = settings?.tilePatternTextureSrc || resolveMiniPreviewTextureSource(definition, 'floor');
    if (textureSource) {
        const loader = new THREE.TextureLoader();
        loader.setCrossOrigin('anonymous');
        const texture = loader.load(resolveUrl(textureSource), () => {
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.wrapS = THREE.RepeatWrapping;
            texture.wrapT = THREE.RepeatWrapping;
            texture.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 1);
            material.color.set(0xffffff);
            material.map = texture;
            material.needsUpdate = true;
            console.info('[RoomMiniPreview] Floor texture loaded.', { source: resolveUrl(textureSource), width: texture.image?.naturalWidth || texture.image?.width || 0, height: texture.image?.naturalHeight || texture.image?.height || 0, generatedTilePattern: Boolean(settings?.tilePatternTextureSrc) });
            onTextureUpdate?.();
        }, undefined, (error) => console.warn('[RoomMiniPreview] Floor texture could not be loaded.', resolveUrl(textureSource), error));
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.repeat.set(1, 1);
        material.map = texture;
    }
    const floor = new THREE.Mesh(geometry, material);
    floor.position.y = model.floorY;
    floor.receiveShadow = true;
    return floor;
};
const makeWall = (wall, model, isDarkMode, definition, renderer, onTextureUpdate) => {
    const thickness = Math.max(0.075, Math.min(0.13, model.span * 0.018));
    const geometry = new THREE.BoxGeometry(wall.length, model.wallHeight, thickness);
    const material = new THREE.MeshStandardMaterial({
        color: materialColor(definition, isDarkMode ? 0xe7eaf0 : 0xf4f5f7),
        roughness: THREE.MathUtils.clamp(Number(definition?.roughness ?? 0.86), 0.15, 1),
        metalness: THREE.MathUtils.clamp(Number(definition?.metallic ?? 0), 0, 1),
        transparent: Boolean(wall.hidden),
        opacity: wall.hidden ? 0.66 : 1,
        depthWrite: !wall.hidden,
        side: THREE.DoubleSide,
    });
    setPreviewMap(material, definition, definition?.repeat || definition?.texture?.repeat || [1.5, 1.5], renderer, onTextureUpdate);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(wall.midpoint.x - model.center.x, model.floorY + model.wallHeight / 2, wall.midpoint.z - model.center.z);
    mesh.rotation.y = wall.angle;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
};
const makePreviewElement = (element, model) => {
    const geometry = new THREE.BoxGeometry(element.size.x, element.size.y, element.size.z);
    const material = new THREE.MeshStandardMaterial({
        color: element.color || 0x9ba8b7,
        roughness: 0.82,
        metalness: 0.02,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(element.center.x - model.center.x, element.center.y, element.center.z - model.center.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
};
const makeOpeningMarker = (opening, model) => {
    const geometry = new THREE.PlaneGeometry(opening.width, opening.height);
    const isWindow = opening.type.includes('window');
    const material = new THREE.MeshStandardMaterial({
        color: isWindow ? 0x8fc4de : 0x64748b,
        roughness: isWindow ? 0.18 : 0.72,
        metalness: isWindow ? 0.12 : 0,
        transparent: isWindow,
        opacity: isWindow ? 0.54 : 0.92,
        side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(opening.center.x - model.center.x, opening.center.y, opening.center.z - model.center.z);
    mesh.rotation.y = opening.wallAngle;
    return mesh;
};
export const RoomMini3DPreview = ({ room, cameraPose, materialState = {}, isDarkMode = true, interactive = false, onOrbitCamera, onPanCamera, onZoomCamera, onOpenCameraSettings, }) => {
    const hostRef = useRef(null);
    const sceneRef = useRef(null);
    const rendererRef = useRef(null);
    const cameraRef = useRef(null);
    const roomGroupRef = useRef(null);
    const markerRef = useRef(null);
    const pointerRef = useRef(null);
    const resolvedMaterials = useMemo(() => resolveRoomMiniPreviewMaterials(room, materialState), [room, materialState]);
    useEffect(() => {
        const host = hostRef.current;
        if (!host)
            return undefined;
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
        }
        catch (error) {
            return undefined;
        }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(isDarkMode ? 0x08111f : 0xf1f5f9, 1);
        renderer.domElement.className = 'block h-full w-full';
        renderer.domElement.style.touchAction = 'none';
        host.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xffffff, 0x8c9aab, 2.0));
        const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
        keyLight.position.set(5, 9, 6);
        scene.add(keyLight);
        const fillLight = new THREE.DirectionalLight(0xc7d9ff, 0.8);
        fillLight.position.set(-5, 4, -4);
        scene.add(fillLight);
        const camera = new THREE.PerspectiveCamera(38, 1, 0.04, 10000);
        const roomGroup = new THREE.Group();
        scene.add(roomGroup);
        rendererRef.current = renderer;
        sceneRef.current = scene;
        cameraRef.current = camera;
        roomGroupRef.current = roomGroup;
        const render = () => {
            const width = Math.max(90, host.clientWidth || 280);
            const height = Math.max(90, host.clientHeight || 176);
            const activeCamera = cameraRef.current;
            renderer.setSize(width, height, false);
            if (activeCamera?.isPerspectiveCamera) activeCamera.aspect = width / height;
            if (activeCamera?.isOrthographicCamera) {
                const halfHeight = Math.max(0.1, Math.abs(activeCamera.top));
                activeCamera.left = -halfHeight * (width / height);
                activeCamera.right = halfHeight * (width / height);
                activeCamera.top = halfHeight;
                activeCamera.bottom = -halfHeight;
            }
            activeCamera?.updateProjectionMatrix?.();
            if (activeCamera) renderer.render(scene, activeCamera);
        };
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(render) : null;
        observer?.observe(host);
        render();
        return () => {
            observer?.disconnect();
            if (roomGroup.children.length)
                disposeObject(roomGroup);
            renderer.dispose();
            renderer.domElement.remove();
            sceneRef.current = null;
            rendererRef.current = null;
            cameraRef.current = null;
            roomGroupRef.current = null;
            markerRef.current = null;
        };
    }, [isDarkMode]);
    useEffect(() => {
        const group = roomGroupRef.current;
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        if (!group || !cameraRef.current || !renderer || !scene)
            return;
        [...group.children].forEach((child) => {
            group.remove(child);
            disposeObject(child);
        });
        markerRef.current = null;
        const model = buildRoomMiniPreviewGeometry(room);
        if (!model) {
            renderer.render(scene, cameraRef.current);
            return;
        }
        const renderAgain = () => renderer.render(scene, cameraRef.current);
        group.add(makeRoomFloor(model, resolvedMaterials.floor, isDarkMode, renderer, renderAgain));
        model.walls.forEach((wall) => {
            const definition = resolvedMaterials.walls?.[wall.sourceGlobalId] || resolvedMaterials.defaultWall || resolvedMaterials.walls?.fallback || null;
            group.add(makeWall(wall, model, isDarkMode, definition, renderer, renderAgain));
        });
        model.elements.forEach((element) => group.add(makePreviewElement(element, model)));
        model.openings.forEach((opening) => group.add(makeOpeningMarker(opening, model)));
        const grid = new THREE.GridHelper(model.span * 2.5, 20, isDarkMode ? 0x384a62 : 0xcbd5e1, isDarkMode ? 0x25364b : 0xe2e8f0);
        grid.position.y = model.floorY - 0.035;
        group.add(grid);
        const marker = new THREE.Group();
        const markerDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.045, 18), new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.45, metalness: 0.04 }));
        markerDisc.position.y = model.floorY + 0.04;
        const markerArrow = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.22, 5), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.42, metalness: 0.04 }));
        markerArrow.rotation.x = Math.PI / 2;
        markerArrow.position.set(0, model.floorY + 0.16, 0.16);
        marker.add(markerDisc, markerArrow);
        group.add(marker);
        markerRef.current = marker;
        const span = model.span;
        const activeCamera = cameraRef.current;
        activeCamera.position.set(span * 1.72, model.wallHeight * 1.2 + span * 0.38, span * 1.82);
        activeCamera.lookAt(0, model.floorY + model.wallHeight * 0.38, 0);
        activeCamera.near = Math.max(0.02, span * 0.002);
        activeCamera.far = span * 30 + model.wallHeight * 10;
        activeCamera.updateProjectionMatrix();
        renderer.render(scene, activeCamera);
    }, [room, isDarkMode, resolvedMaterials]);
    useEffect(() => {
        const marker = markerRef.current;
        const model = buildRoomMiniPreviewGeometry(room);
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const host = hostRef.current;
        if (!marker || !model || !renderer || !scene || !host || !cameraPose?.eye || !cameraPose?.look)
            return;
        const eye = cameraPose.eye.slice(0, 3).map(Number);
        const look = cameraPose.look.slice(0, 3).map(Number);
        if (![...eye, ...look].every(Number.isFinite))
            return;
        const minX = model.bounds.minX - model.span * 0.25;
        const maxX = model.bounds.maxX + model.span * 0.25;
        const minZ = model.bounds.minZ - model.span * 0.25;
        const maxZ = model.bounds.maxZ + model.span * 0.25;
        marker.position.set(THREE.MathUtils.clamp(eye[0], minX, maxX) - model.center.x, 0, THREE.MathUtils.clamp(eye[2], minZ, maxZ) - model.center.z);
        marker.rotation.y = Math.atan2(look[0] - eye[0], look[2] - eye[2]);
        const width = Math.max(90, host.clientWidth || 280);
        const height = Math.max(90, host.clientHeight || 176);
        const aspect = width / height;
        let camera = cameraRef.current;
        if (cameraPose.projection === 'ortho') {
            if (!camera?.isOrthographicCamera) {
                const scale = Math.max(model.span * 0.45, Number(cameraPose.orthoScale) || model.span * 2.5);
                camera = new THREE.OrthographicCamera(-scale * aspect / 2, scale * aspect / 2, scale / 2, -scale / 2, 0.02, model.span * 40 + model.wallHeight * 12);
                cameraRef.current = camera;
            }
            const scale = Math.max(model.span * 0.35, Number(cameraPose.orthoScale) || model.span * 2.5);
            camera.left = -scale * aspect / 2;
            camera.right = scale * aspect / 2;
            camera.top = scale / 2;
            camera.bottom = -scale / 2;
        } else {
            if (!camera?.isPerspectiveCamera) {
                camera = new THREE.PerspectiveCamera(52, aspect, 0.02, model.span * 40 + model.wallHeight * 12);
                cameraRef.current = camera;
            }
            camera.aspect = aspect;
            camera.fov = THREE.MathUtils.clamp(Number(cameraPose.fov) || 52, 25, 100);
        }
        camera.near = Math.max(0.02, model.span * 0.0015);
        camera.far = model.span * 40 + model.wallHeight * 12;
        camera.position.set(eye[0] - model.center.x, eye[1], eye[2] - model.center.z);
        const up = Array.isArray(cameraPose.up) && cameraPose.up.length >= 3 ? cameraPose.up : [0, 1, 0];
        camera.up.set(
            Number.isFinite(Number(up[0])) ? Number(up[0]) : 0,
            Number.isFinite(Number(up[1])) ? Number(up[1]) : 1,
            Number.isFinite(Number(up[2])) ? Number(up[2]) : 0,
        );
        camera.lookAt(look[0] - model.center.x, look[1], look[2] - model.center.z);
        camera.updateProjectionMatrix();
        renderer.render(scene, camera);
    }, [room, cameraPose]);
    const handlePointerDown = (event) => {
        if (!interactive)
            return;
        const mode = event.shiftKey || event.button === 1 || event.button === 2 ? 'pan' : 'orbit';
        if (mode === 'orbit' && !onOrbitCamera) return;
        if (mode === 'pan' && !onPanCamera) return;
        event.preventDefault();
        if (event.button === 2) event.stopPropagation();
        pointerRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, mode };
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        }
        catch (error) {
            pointerRef.current = null;
        }
    };
    const handlePointerMove = (event) => {
        if (!pointerRef.current || pointerRef.current.id !== event.pointerId)
            return;
        const deltaX = event.clientX - pointerRef.current.x;
        const deltaY = event.clientY - pointerRef.current.y;
        const mode = pointerRef.current.mode;
        pointerRef.current = { ...pointerRef.current, x: event.clientX, y: event.clientY };
        if (Math.abs(deltaX) + Math.abs(deltaY) <= 0) return;
        if (mode === 'pan') onPanCamera?.({ deltaX, deltaY });
        else onOrbitCamera?.({ deltaX, deltaY });
    };
    const handleWheel = (event) => {
        if (!interactive || !onZoomCamera) return;
        event.preventDefault();
        onZoomCamera?.({ deltaY: event.deltaY });
    };
    const handlePointerUp = (event) => {
        pointerRef.current = null;
        try {
            if (event.currentTarget.hasPointerCapture?.(event.pointerId))
                event.currentTarget.releasePointerCapture(event.pointerId);
        }
        catch (error) {
            return;
        }
    };
    const hasGeometry = Boolean(buildRoomMiniPreviewGeometry(room));
    const floorLabel = resolvedMaterials.floor?.name || resolvedMaterials.floor?.label || '';
    const wallLabel = resolvedMaterials.defaultWall?.name || resolvedMaterials.defaultWall?.label || '';
    return (<div className="relative h-full w-full overflow-hidden rounded-lg">
      <div ref={hostRef} className="absolute inset-0" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onLostPointerCapture={handlePointerUp} onWheel={handleWheel} onContextMenu={(event) => event.preventDefault()} style={{ cursor: interactive ? 'grab' : 'default', touchAction: 'none' }} aria-label="Miniature 3D room preview"/>
      <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-md border border-slate-500/30 bg-slate-950/65 px-1.5 py-1 text-[8px] font-bold text-slate-100 backdrop-blur">
        <Box className="h-3 w-3 text-sky-300"/> ROOM 3D PREVIEW
      </div>
      {onOpenCameraSettings && (<button type="button" onClick={onOpenCameraSettings} className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-md border border-slate-500/40 bg-slate-950/80 px-2 py-1 text-[8px] font-bold text-slate-100 shadow-lg backdrop-blur hover:border-[#ff914d] hover:text-[#ffb27f]" title="Open room camera settings" aria-label="Open room camera settings">
          <Settings2 className="h-3 w-3"/> Camera
        </button>)}
      <div className="pointer-events-none absolute bottom-2 left-2 flex flex-wrap items-center gap-1">
        {floorLabel && <span className="rounded bg-slate-950/75 px-1.5 py-1 text-[7px] font-semibold text-slate-100">Floor · {floorLabel}</span>}
        {wallLabel && <span className="rounded bg-slate-950/75 px-1.5 py-1 text-[7px] font-semibold text-slate-100">Wall · {wallLabel}</span>}
        {!floorLabel && !wallLabel && (<span className="rounded bg-slate-950/70 px-1.5 py-1 text-[8px] text-slate-100">
            {interactive ? <><Rotate3D className="mr-1 inline h-3 w-3 text-sky-300"/>Drag to change the main camera angle</> : 'Room preview'}
          </span>)}
      </div>
      {!hasGeometry && <div className="absolute inset-0 flex items-center justify-center bg-slate-950/45 text-[10px] text-slate-300">Select a room to preview its 3D shell</div>}
    </div>);
};
export default RoomMini3DPreview;
