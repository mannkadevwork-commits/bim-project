import * as WebIFC from 'web-ifc';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'node:url';
import { Document, Accessor, Node, Buffer, Texture } from '@gltf-transform/core';
import { buildFaceProjectedSurfaceUVs, getBoundsFromPositions, getIfcTextureBaseColorFactor } from './floorTileUv.mjs';
import { isFloorTilePatternCurrent } from '../../shared/floorTileLayout.mjs';

interface StructuralEditEntry { visible?: boolean; }
interface MaterialDefinition {
    kind?: 'color' | 'fabric' | 'texture';
    color?: string;
    rgb: [number, number, number];
    texture?: { id?: string; name?: string; src?: string; sourceSrc?: string; repeat?: [number, number] } | null;
    textureSrc?: string;
    sourceTextureSrc?: string;
    repeat?: [number, number];
    uvRotation?: number;
    roughness?: number;
    metallic?: number;
    layout?: 'grid' | 'brick' | 'herringbone';
    tileSizeMm?: { width?: number; length?: number };
    groutWidthMm?: number;
    groutColor?: string;
    brickOffset?: number;
    alignment?: 'center' | 'corner' | 'custom';
    originMm?: { x?: number; z?: number };
    floorTileSettings?: Record<string, unknown>;
    tilePatternTextureSrc?: string | null;
    tilePatternSourceTextureSrc?: string | null;
    tilePatternLayoutKey?: string | null;
}

interface MaterialOverrideEntry extends MaterialDefinition {
    surfaceScope?: 'interior' | 'exterior' | 'both' | 'scoped' | null;
    surfaces?: {
        interior?: MaterialDefinition;
        exterior?: MaterialDefinition;
    };
}

export interface ExtractGeometryOptions {
    structuralEdits?: Record<string, StructuralEditEntry>;
    materialOverrides?: Record<string, MaterialOverrideEntry>;
    assetsDirectory?: string;
}

function applyMatrix(x: number, y: number, z: number, m: number[]) {
    return {
        x: x * m[0] + y * m[4] + z * m[8] + m[12],
        y: x * m[1] + y * m[5] + z * m[9] + m[13],
        z: x * m[2] + y * m[6] + z * m[10] + m[14]
    };
}

function getGlobalId(ifcApi: WebIFC.IfcAPI, modelId: number, expressID: number): string | null {
    try {
        const line = ifcApi.GetLine(modelId, expressID);
        const globalId = line?.GlobalId?.value;
        return typeof globalId === 'string' ? globalId : null;
    } catch {
        return null;
    }
}

function resolveTexturePath(src: string | undefined, assetsDirectory?: string): string | null {
    if (!src) return null;
    let clean = String(src).split('?')[0].split('#')[0];
    if (/^https?:\/\//i.test(clean)) {
        try {
            const parsed = new URL(clean);
            if (!parsed.pathname.startsWith('/assets/')) return null;
            clean = parsed.pathname;
        } catch {
            return null;
        }
    }

    const resolveWithin = (baseDirectory: string, relativePath: string): string | null => {
        const base = path.resolve(baseDirectory);
        const candidate = path.resolve(base, relativePath);
        if (candidate !== base && !candidate.startsWith(`${base}${path.sep}`)) return null;
        return fs.existsSync(candidate) ? candidate : null;
    };

    if (clean.startsWith('/materials/')) {
        const compilerMaterials = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'materials');
        return resolveWithin(compilerMaterials, clean.slice('/materials/'.length));
    }
    if (clean.startsWith('/assets/')) {
        if (!assetsDirectory) return null;
        return resolveWithin(assetsDirectory, clean.slice('/assets/'.length));
    }
    if (path.isAbsolute(clean) && fs.existsSync(clean)) return clean;
    if (assetsDirectory) return resolveWithin(assetsDirectory, clean);
    return null;
}

function mimeFor(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if (ext === '.webp') return 'image/webp';
    return 'image/png';
}

function getMaterialTextureSource(definition: MaterialDefinition): string | undefined {
    if (definition.texture?.src) return definition.texture.src;
    if (definition.textureSrc) return definition.textureSrc;
    return undefined;
}

function getMaterialTextureRepeat(definition: MaterialDefinition): [number, number] {
    const source = definition.texture?.repeat || definition.repeat || [2, 2];
    return [0, 1].map((axis) => {
        const value = Number(source[axis]);
        return Number.isFinite(value) ? Math.max(0.25, Math.min(64, value)) : 2;
    }) as [number, number];
}

function getMaterialUvRotation(definition: MaterialDefinition): number {
    const value = Number(definition.uvRotation);
    return Number.isFinite(value) ? Math.max(-180, Math.min(180, value)) : 0;
}

function getTilePatternTexturePath(definition: MaterialDefinition, assetsDirectory?: string): string | null {
    const sourceTexture = getMaterialTextureSource(definition);
    if (!isFloorTilePatternCurrent(definition, sourceTexture || null)) return null;
    const texturePath = resolveTexturePath(definition.tilePatternTextureSrc || undefined, assetsDirectory);
    return texturePath && fs.existsSync(texturePath) ? texturePath : null;
}

function createTexture(doc: Document, texturePath: string, id: string): Texture {
    return doc.createTexture(id).setMimeType(mimeFor(texturePath)).setImage(fs.readFileSync(texturePath));
}


function buildBoxProjectedUVs(positions: Float32Array, normals: Float32Array, repeat: [number, number]): Float32Array {
    const uv = new Float32Array((positions.length / 3) * 2);
    const rx = Math.max(0.01, repeat[0]);
    const rz = Math.max(0.01, repeat[1]);
    for (let i = 0; i < positions.length / 3; i++) {
        const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
        const nx = Math.abs(normals[i * 3]), ny = Math.abs(normals[i * 3 + 1]), nz = Math.abs(normals[i * 3 + 2]);
        let u: number; let v: number;
        if (ny >= nx && ny >= nz) { u = x; v = z; }
        else if (nx >= nz) { u = z; v = y; }
        else { u = x; v = y; }
        uv[i * 2] = u * rx;
        uv[i * 2 + 1] = v * rz;
    }
    return uv;
}

function buildNormalizedSurfaceUVs(
    positions: Float32Array,
    indices: ArrayLike<number>,
    repeat: [number, number],
    uvRotation = 0,
    projectionBounds: number[] | null = null,
    tileSettings: MaterialDefinition | null = null,
): Float32Array {
    const bounds = projectionBounds || getBoundsFromPositions(positions);
    return buildFaceProjectedSurfaceUVs(positions, indices, bounds, repeat, uvRotation, tileSettings);
}

function duplicateTriangleVertices(
    positions: Float32Array,
    normals: Float32Array,
    sourceIndices: ArrayLike<number>,
): { positions: Float32Array; normals: Float32Array; indices: Uint32Array } {
    const expandedPositions = new Float32Array(sourceIndices.length * 3);
    const expandedNormals = new Float32Array(sourceIndices.length * 3);
    const expandedIndices = new Uint32Array(sourceIndices.length);
    for (let corner = 0; corner < sourceIndices.length; corner += 1) {
        const sourceIndex = Number(sourceIndices[corner]);
        const sourceOffset = sourceIndex * 3;
        const targetOffset = corner * 3;
        expandedPositions[targetOffset] = positions[sourceOffset];
        expandedPositions[targetOffset + 1] = positions[sourceOffset + 1];
        expandedPositions[targetOffset + 2] = positions[sourceOffset + 2];
        expandedNormals[targetOffset] = normals[sourceOffset];
        expandedNormals[targetOffset + 1] = normals[sourceOffset + 1];
        expandedNormals[targetOffset + 2] = normals[sourceOffset + 2];
        expandedIndices[corner] = corner;
    }
    return { positions: expandedPositions, normals: expandedNormals, indices: expandedIndices };
}

function computeIfcProductProjectionBounds(ifcApi: WebIFC.IfcAPI, modelId: number, flatMesh: WebIFC.FlatMesh): number[] | null {
    const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const geometries = flatMesh?.geometries;
    if (!geometries) return null;
    for (let index = 0; index < geometries.size(); index += 1) {
        const placedGeometry = geometries.get(index);
        const geometry = ifcApi.GetGeometry(modelId, placedGeometry.geometryExpressID);
        try {
            const vertices = ifcApi.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize()) as unknown as number[];
            const matrix = Array.from(placedGeometry.flatTransformation) as number[];
            for (let vertex = 0; vertex < vertices.length / 6; vertex += 1) {
                const point = applyMatrix(Number(vertices[vertex * 6]), Number(vertices[vertex * 6 + 1]), Number(vertices[vertex * 6 + 2]), matrix);
                bounds[0] = Math.min(bounds[0], point.x);
                bounds[1] = Math.min(bounds[1], point.y);
                bounds[2] = Math.min(bounds[2], point.z);
                bounds[3] = Math.max(bounds[3], point.x);
                bounds[4] = Math.max(bounds[4], point.y);
                bounds[5] = Math.max(bounds[5], point.z);
            }
        } finally {
            try { geometry.delete(); } catch {}
        }
    }
    return bounds.every(Number.isFinite) ? bounds : null;
}

interface WallContext {
    axis: 0 | 2;
    axisMin: number;
    axisMax: number;
    center: number;
    thickness: number;
    isExterior: boolean;
    interiorIsMinSide: boolean;
}

type Bounds6 = [number, number, number, number, number, number];

function expandBounds(bounds: Bounds6, p: { x: number; y: number; z: number }) {
    bounds[0] = Math.min(bounds[0], p.x);
    bounds[1] = Math.min(bounds[1], p.y);
    bounds[2] = Math.min(bounds[2], p.z);
    bounds[3] = Math.max(bounds[3], p.x);
    bounds[4] = Math.max(bounds[4], p.y);
    bounds[5] = Math.max(bounds[5], p.z);
}

function buildWallContexts(ifcApi: WebIFC.IfcAPI, modelId: number, materialOverrides: Record<string, MaterialOverrideEntry>): Map<number, WallContext> {
    const scopedGlobalIds = new Set(
        Object.entries(materialOverrides)
            .filter(([, value]) => value?.surfaceScope === 'scoped' || ['interior', 'exterior', 'both'].includes(String(value?.surfaceScope)))
            .map(([globalId]) => globalId),
    );
    if (!scopedGlobalIds.size) return new Map();
    const wallExpressIds = new Set<number>();
    for (const type of [WebIFC.IFCWALL, WebIFC.IFCWALLSTANDARDCASE]) {
        const ids = ifcApi.GetLineIDsWithType(modelId, type) as any;
        for (const id of (Array.from(ids || []) as unknown[])) wallExpressIds.add(Number(id));
    }
    const relevantWallIds = new Set<number>();
    for (const globalId of scopedGlobalIds) {
        try {
            const expressId = Number(ifcApi.GetExpressIdFromGuid(modelId, globalId));
            if (wallExpressIds.has(expressId)) relevantWallIds.add(expressId);
        } catch {}
    }
    if (!relevantWallIds.size) return new Map();
    const wallBounds = new Map<number, Bounds6>();
    const allWallBounds: Bounds6 = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    ifcApi.StreamMeshes(modelId, Array.from(wallExpressIds), (flatMesh: WebIFC.FlatMesh) => {
        const expressID = Number(flatMesh.expressID);
        if (!wallExpressIds.has(expressID)) return;
        let bounds = wallBounds.get(expressID);
        if (!bounds) {
            bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
            wallBounds.set(expressID, bounds);
        }
        const geometries = flatMesh?.geometries;
        if (!geometries) return;
        for (let i = 0; i < geometries.size(); i++) {
            const placed = geometries.get(i);
            const geometry = ifcApi.GetGeometry(modelId, placed.geometryExpressID);
            try {
                const vertexData = ifcApi.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
                const matrix = Array.from(placed.flatTransformation || [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]) as number[];
                for (let v = 0; v < vertexData.length / 6; v++) {
                    const p = applyMatrix(vertexData[v * 6], vertexData[v * 6 + 1], vertexData[v * 6 + 2], matrix);
                    expandBounds(bounds, p);
                    expandBounds(allWallBounds, p);
                }
            } finally {
                try { geometry.delete(); } catch {}
            }
        }
    });
    if (!Number.isFinite(allWallBounds[0])) return new Map();
    const result = new Map<number, WallContext>();
    for (const expressID of relevantWallIds) {
        const bounds = wallBounds.get(expressID);
        if (!bounds || !Number.isFinite(bounds[0])) continue;
        const sizeX = bounds[3] - bounds[0];
        const sizeZ = bounds[5] - bounds[2];
        const axis: 0 | 2 = sizeX <= sizeZ ? 0 : 2;
        const axisMin = bounds[axis];
        const axisMax = bounds[axis + 3];
        const center = (axisMin + axisMax) * 0.5;
        const thickness = Math.max(axisMax - axisMin, 1e-5);
        const globalMin = allWallBounds[axis];
        const globalMax = allWallBounds[axis + 3];
        const exteriorTolerance = Math.max(thickness * 1.5, 0.05);
        const nearMinBoundary = Math.abs(center - globalMin) <= exteriorTolerance;
        const nearMaxBoundary = Math.abs(center - globalMax) <= exteriorTolerance;
        const isExterior = nearMinBoundary || nearMaxBoundary;
        const globalCenter = (globalMin + globalMax) * 0.5;
        const interiorIsMinSide = globalCenter <= center;
        result.set(expressID, { axis, axisMin, axisMax, center, thickness, isExterior, interiorIsMinSide });
    }
    return result;
}

function isScopedOverride(override?: MaterialOverrideEntry): boolean {
    return !!override && (
        override.surfaceScope === 'scoped' ||
        override.surfaceScope === 'interior' ||
        override.surfaceScope === 'exterior' ||
        override.surfaceScope === 'both'
    );
}

function getRequestedSurfaceDefinitions(override: MaterialOverrideEntry): Array<{ side: 'interior' | 'exterior'; definition: MaterialDefinition }> {
    if (override.surfaceScope === 'scoped' || override.surfaces) {
        const result: Array<{ side: 'interior' | 'exterior'; definition: MaterialDefinition }> = [];
        if (override.surfaces?.interior) result.push({ side: 'interior', definition: override.surfaces.interior });
        if (override.surfaces?.exterior) result.push({ side: 'exterior', definition: override.surfaces.exterior });
        return result;
    }
    if (override.surfaceScope === 'interior') return [{ side: 'interior', definition: override }];
    if (override.surfaceScope === 'exterior') return [{ side: 'exterior', definition: override }];
    if (override.surfaceScope === 'both') return [{ side: 'interior', definition: override }, { side: 'exterior', definition: override }];
    return [];
}

function createMaterialFromDefinition(
    doc: Document,
    definition: MaterialDefinition,
    sourceColor: [number, number, number, number],
    assetsDirectory?: string,
    idPrefix = 'material',
): { material: any; texture: Texture | null } {
    const [r, g, b] = Array.isArray(definition.rgb) ? definition.rgb : [sourceColor[0], sourceColor[1], sourceColor[2]];
    const alpha = sourceColor[3] === 0 || sourceColor[3] === undefined ? 1 : sourceColor[3];
    let texture: Texture | null = null;
    if ((definition.kind === 'fabric' || definition.kind === 'texture') && getMaterialTextureSource(definition)) {
        const generatedPatternPath = getTilePatternTexturePath(definition, assetsDirectory);
        const texturePath = generatedPatternPath || resolveTexturePath(getMaterialTextureSource(definition), assetsDirectory);
        if (texturePath) texture = createTexture(doc, texturePath, `Tex_${idPrefix}_${definition.texture?.id || 'material'}`);
    }
    const baseFactor: [number, number, number, number] = texture ? [1, 1, 1, alpha] : [r, g, b, alpha];
    const material = doc.createMaterial(idPrefix)
        .setBaseColorFactor(baseFactor)
        .setDoubleSided(true)
        .setRoughnessFactor(definition.roughness ?? 0.8)
        .setMetallicFactor(definition.metallic ?? 0.0);
    if (texture) material.setBaseColorTexture(texture);
    return { material, texture };
}

function addTrianglePrimitive(
    doc: Document,
    buffer: Buffer,
    rootNode: Node,
    positions: number[],
    normals: number[],
    indices: number[],
    sourceColor: [number, number, number, number],
    definition: MaterialDefinition,
    assetsDirectory: string | undefined,
    nodeName: string,
    projectionBounds: number[] | null = null,
): void {
    if (!positions.length) return;
    const positionArray = new Float32Array(positions);
    const normalArray = new Float32Array(normals);
    const sourceTexturePath = (definition.kind === 'fabric' || definition.kind === 'texture')
        ? resolveTexturePath(getMaterialTextureSource(definition), assetsDirectory)
        : null;
    const generatedPatternPath = (definition.kind === 'fabric' || definition.kind === 'texture')
        ? getTilePatternTexturePath(definition, assetsDirectory)
        : null;
    const texturePath = generatedPatternPath || sourceTexturePath;
    const repeat = texturePath ? getMaterialTextureRepeat(definition) : [1, 1] as [number, number];
    const hasTexture = Boolean(texturePath);
    const uv = hasTexture
        ? buildNormalizedSurfaceUVs(positionArray, indices, repeat, getMaterialUvRotation(definition), projectionBounds, generatedPatternPath ? definition : null)
        : buildBoxProjectedUVs(positionArray, normalArray, repeat);
    const indexAccessor = doc.createAccessor().setType(Accessor.Type.SCALAR).setArray(new Uint32Array(indices)).setBuffer(buffer);
    const positionAccessor = doc.createAccessor().setType(Accessor.Type.VEC3).setArray(positionArray).setBuffer(buffer);
    const normalAccessor = doc.createAccessor().setType(Accessor.Type.VEC3).setArray(normalArray).setBuffer(buffer);
    const uvAccessor = doc.createAccessor().setType(Accessor.Type.VEC2).setArray(uv).setBuffer(buffer);
    const { material, texture } = createMaterialFromDefinition(doc, definition, sourceColor, assetsDirectory, nodeName);
    const primitive = doc.createPrimitive()
        .setAttribute('POSITION', positionAccessor)
        .setAttribute('NORMAL', normalAccessor)
        .setAttribute('TEXCOORD_0', uvAccessor)
        .setIndices(indexAccessor)
        .setMaterial(material);
    const gltfMesh = doc.createMesh(`Mesh_${nodeName}`).addPrimitive(primitive);
    const geometryNode = doc.createNode(`Geom_${nodeName}`).setMesh(gltfMesh);
    rootNode.addChild(geometryNode);
    void texture;
}

function getNonRenderableIfcTypeName(ifcApi: WebIFC.IfcAPI, modelId: number, expressID: number): string | null {
    try {
        const typeCode = ifcApi.GetLineType(modelId, expressID);
        const rawName = ifcApi.GetNameFromTypeCode(typeCode);
        const typeName = String(rawName || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (typeName.startsWith('IFCOPENING') || typeName === 'IFCSPACE') return typeName;
    } catch {}
    return null;
}

type DefaultVisualSurfaceKind = 'wall' | 'floor';

function getIfcVisualSurfaceKind(ifcApi: WebIFC.IfcAPI, modelId: number, expressID: number): DefaultVisualSurfaceKind | null {
    try {
        const typeCode = ifcApi.GetLineType(modelId, expressID);
        const typeName = String(ifcApi.GetNameFromTypeCode(typeCode) || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (typeName === 'IFCWALL' || typeName === 'IFCWALLSTANDARDCASE') return 'wall';
        if (typeName === 'IFCCOVERING') {
            const line: any = ifcApi.GetLine(modelId, expressID);
            const predefined = String(line?.PredefinedType?.value ?? line?.PredefinedType ?? '').toUpperCase();
            return predefined.includes('FLOORING') ? 'floor' : null;
        }
        if (typeName === 'IFCSLAB') {
            const line: any = ifcApi.GetLine(modelId, expressID);
            const predefined = String(line?.PredefinedType?.value ?? line?.PredefinedType ?? '').toUpperCase();
            const objectName = String(line?.Name?.value ?? line?.Name ?? '').toLowerCase();
            if (predefined === 'FLOOR' || predefined === 'BASESLAB' || predefined === 'LANDING') return 'floor';
            if (!predefined && /\b(main\s+)?floor\b|\blanding\b/.test(objectName) && !/roof|balcony|deck/.test(objectName)) return 'floor';
            return null;
        }
    } catch {}
    return null;
}

function getDefaultVisualTexture(doc: Document, kind: DefaultVisualSurfaceKind, cache: Map<string, Texture>): Texture | null {
    const cached = cache.get(kind);
    if (cached) return cached;
    const assetName = kind === 'wall' ? 'ifc-wall-plaster.png' : 'ifc-floor-tile.png';
    const assetPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'visual_assets', assetName);
    if (!fs.existsSync(assetPath)) {
        console.warn(`[VisualMaterials] Default ${kind} texture missing at ${assetPath}; preserving flat IFC material.`);
        return null;
    }
    const texture = createTexture(doc, assetPath, `HCI_Default_${kind}_Texture`);
    cache.set(kind, texture);
    return texture;
}

export function extractGeometry(
    ifcApi: WebIFC.IfcAPI,
    modelId: number,
    doc: Document,
    buffer: Buffer,
    nodeName: string,
    options?: ExtractGeometryOptions,
): Node {
    const rootNode = doc.createNode(nodeName);
    const structuralEdits = options?.structuralEdits;
    const materialOverrides = options?.materialOverrides;
    const assetsDirectory = options?.assetsDirectory;
    const needsGlobalId = Boolean(structuralEdits || materialOverrides);
    const hasScopedWalls = Object.values(materialOverrides || {}).some(isScopedOverride);
    const wallContexts = hasScopedWalls ? buildWallContexts(ifcApi, modelId, materialOverrides || {}) : new Map<number, WallContext>();
    const skippedIfcTypes = new Map<string, number>();
    const defaultVisualTextures = new Map<string, Texture>();
    let texturedWallMeshes = 0;
    let texturedFloorMeshes = 0;

    ifcApi.StreamAllMeshes(modelId, (flatMesh: WebIFC.FlatMesh) => {
        const nonRenderableType = getNonRenderableIfcTypeName(ifcApi, modelId, Number(flatMesh.expressID));
        if (nonRenderableType) {
            skippedIfcTypes.set(nonRenderableType, (skippedIfcTypes.get(nonRenderableType) || 0) + 1);
            return;
        }
        const globalId = needsGlobalId ? getGlobalId(ifcApi, modelId, flatMesh.expressID) : null;
        if (structuralEdits && globalId && structuralEdits[globalId]?.visible === false) return;

        const materialOverride = materialOverrides && globalId ? materialOverrides[globalId] : undefined;
        const hasImageFinish = Boolean(materialOverride
            && (materialOverride.kind === 'fabric' || materialOverride.kind === 'texture')
            && getMaterialTextureSource(materialOverride));
        const productProjectionBounds = hasImageFinish ? computeIfcProductProjectionBounds(ifcApi, modelId, flatMesh) : null;
        const defaultVisualSurfaceKind = materialOverride ? null : getIfcVisualSurfaceKind(ifcApi, modelId, Number(flatMesh.expressID));
        const size = flatMesh.geometries.size();
        const wallContext = materialOverride && wallContexts.get(Number(flatMesh.expressID));

        for (let i = 0; i < size; i++) {
            const placedGeometry = flatMesh.geometries.get(i);
            const geometry = ifcApi.GetGeometry(modelId, placedGeometry.geometryExpressID);
            const indicesWASM = ifcApi.GetIndexArray(geometry.GetIndexData(), geometry.GetIndexDataSize()) as unknown as number[];
            const verticesWASM = ifcApi.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize()) as unknown as number[];
            const numVertices = verticesWASM.length / 6;
            const positions = new Float32Array(numVertices * 3);
            const normals = new Float32Array(numVertices * 3);
            const matrix = Array.from(placedGeometry.flatTransformation) as number[];

            try {
                for (let v = 0; v < numVertices; v++) {
                    const rawX = verticesWASM[v * 6];
                    const rawY = verticesWASM[v * 6 + 1];
                    const rawZ = verticesWASM[v * 6 + 2];
                    const bakedPos = applyMatrix(rawX, rawY, rawZ, matrix);
                    positions[v * 3] = bakedPos.x;
                    positions[v * 3 + 1] = bakedPos.y;
                    positions[v * 3 + 2] = bakedPos.z;
                    const rawNx = verticesWASM[v * 6 + 3];
                    const rawNy = verticesWASM[v * 6 + 4];
                    const rawNz = verticesWASM[v * 6 + 5];
                    normals[v * 3] = rawNx * matrix[0] + rawNy * matrix[4] + rawNz * matrix[8];
                    normals[v * 3 + 1] = rawNx * matrix[1] + rawNy * matrix[5] + rawNz * matrix[9];
                    normals[v * 3 + 2] = rawNx * matrix[2] + rawNy * matrix[6] + rawNz * matrix[10];
                }

                const { x: r, y: g, z: b, w: a } = placedGeometry.color;
                const safeAlpha = (a === 0 || a === undefined) ? 1.0 : a;

                if (wallContext && isScopedOverride(materialOverride)) {
                    const requested = getRequestedSurfaceDefinitions(materialOverride);
                    const requestedBySide = new Map<'interior' | 'exterior', MaterialDefinition>();
                    for (const entry of requested) requestedBySide.set(entry.side, entry.definition);
                    const buckets = new Map<string, {
                        positions: number[];
                        normals: number[];
                        indices: number[];
                        definition: MaterialDefinition;
                    }>();
                    const nativeDefinition: MaterialDefinition = { rgb: [r, g, b], roughness: 0.8, metallic: 0.0 };
                    const getBucket = (key: string, definition: MaterialDefinition) => {
                        let bucket = buckets.get(key);
                        if (!bucket) {
                            bucket = { positions: [], normals: [], indices: [], definition };
                            buckets.set(key, bucket);
                        }
                        return bucket;
                    };
                    const addTriangle = (bucket: { positions: number[]; normals: number[]; indices: number[]; definition: MaterialDefinition }, ia: number, ib: number, ic: number) => {
                        for (const index of [ia, ib, ic]) {
                            bucket.positions.push(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
                            bucket.normals.push(normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]);
                            bucket.indices.push(bucket.indices.length);
                        }
                    };
                    const axis = wallContext.axis;
                    const axisMin = wallContext.axisMin;
                    const axisMax = wallContext.axisMax;
                    const sideTolerance = Math.max(wallContext.thickness * 0.25, 0.002);

                    for (let t = 0; t < indicesWASM.length; t += 3) {
                        const ia = Number(indicesWASM[t]);
                        const ib = Number(indicesWASM[t + 1]);
                        const ic = Number(indicesWASM[t + 2]);
                        const p0Axis = positions[ia * 3 + axis];
                        const p1Axis = positions[ib * 3 + axis];
                        const p2Axis = positions[ic * 3 + axis];
                        const triCenterAxis = (p0Axis + p1Axis + p2Axis) / 3;
                        const e1x = positions[ib * 3] - positions[ia * 3];
                        const e1y = positions[ib * 3 + 1] - positions[ia * 3 + 1];
                        const e1z = positions[ib * 3 + 2] - positions[ia * 3 + 2];
                        const e2x = positions[ic * 3] - positions[ia * 3];
                        const e2y = positions[ic * 3 + 1] - positions[ia * 3 + 1];
                        const e2z = positions[ic * 3 + 2] - positions[ia * 3 + 2];
                        const fnx = e1y * e2z - e1z * e2y;
                        const fny = e1z * e2x - e1x * e2z;
                        const fnz = e1x * e2y - e1y * e2x;
                        const fl = Math.hypot(fnx, fny, fnz);
                        let side: 'interior' | 'exterior' | null = null;
                        if (fl >= 1e-9) {
                            const thicknessNormal = axis === 0 ? Math.abs(fnx) / fl : Math.abs(fnz) / fl;
                            const distMin = Math.abs(triCenterAxis - axisMin);
                            const distMax = Math.abs(triCenterAxis - axisMax);
                            const nearSide = Math.min(distMin, distMax) <= sideTolerance;
                            if (thicknessNormal >= 0.65 && nearSide) {
                                const minSide = distMin <= distMax;
                                if (!wallContext.isExterior) side = 'interior';
                                else side = minSide === wallContext.interiorIsMinSide ? 'interior' : 'exterior';
                            }
                        }
                        const overrideDefinition = side ? requestedBySide.get(side) : undefined;
                        const definition = overrideDefinition || nativeDefinition;
                        const bucketKey = overrideDefinition ? `override:${side}` : 'native';
                        addTriangle(getBucket(bucketKey, definition), ia, ib, ic);
                    }

                    for (const [key, bucket] of buckets) {
                        addTrianglePrimitive(
                            doc,
                            buffer,
                            rootNode,
                            bucket.positions,
                            bucket.normals,
                            bucket.indices,
                            [r, g, b, safeAlpha],
                            bucket.definition,
                            assetsDirectory,
                            `${flatMesh.expressID}_${i}_${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
                        );
                    }
                    continue;
                }

                const generatedPatternPath = materialOverride ? getTilePatternTexturePath(materialOverride, assetsDirectory) : null;
                if (generatedPatternPath && materialOverride) {
                    const patternPositions: number[] = [];
                    const patternNormals: number[] = [];
                    const patternIndices: number[] = [];
                    const nativePositions: number[] = [];
                    const nativeNormals: number[] = [];
                    const nativeIndices: number[] = [];
                    const productTopY = Number(productProjectionBounds?.[4]);
                    const localBounds = getBoundsFromPositions(positions);
                    const topY = Number.isFinite(productTopY) ? productTopY : Number(localBounds?.[4]);
                    const verticalSpan = Number(productProjectionBounds?.[4]) - Number(productProjectionBounds?.[1]);
                    const topTolerance = Math.max(0.015, (Number.isFinite(verticalSpan) ? verticalSpan : 0) * 0.12);
                    for (let triangle = 0; triangle < indicesWASM.length; triangle += 3) {
                        const ia = Number(indicesWASM[triangle]);
                        const ib = Number(indicesWASM[triangle + 1]);
                        const ic = Number(indicesWASM[triangle + 2]);
                        const a = [positions[ia * 3], positions[ia * 3 + 1], positions[ia * 3 + 2]];
                        const b = [positions[ib * 3], positions[ib * 3 + 1], positions[ib * 3 + 2]];
                        const c = [positions[ic * 3], positions[ic * 3 + 1], positions[ic * 3 + 2]];
                        const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                        const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
                        const nx = e1[1] * e2[2] - e1[2] * e2[1];
                        const ny = e1[2] * e2[0] - e1[0] * e2[2];
                        const nz = e1[0] * e2[1] - e1[1] * e2[0];
                        const normalLength = Math.hypot(nx, ny, nz);
                        const centerY = (a[1] + b[1] + c[1]) / 3;
                        const isTopFloorFace = normalLength > 1e-9
                            && Math.abs(ny) / normalLength >= 0.65
                            && Number.isFinite(topY)
                            && centerY >= topY - topTolerance;
                        const targetPositions = isTopFloorFace ? patternPositions : nativePositions;
                        const targetNormals = isTopFloorFace ? patternNormals : nativeNormals;
                        const targetIndices = isTopFloorFace ? patternIndices : nativeIndices;
                        for (const index of [ia, ib, ic]) {
                            targetPositions.push(positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]);
                            targetNormals.push(normals[index * 3], normals[index * 3 + 1], normals[index * 3 + 2]);
                            targetIndices.push(targetIndices.length);
                        }
                    }
                    if (patternPositions.length) {
                        addTrianglePrimitive(
                            doc,
                            buffer,
                            rootNode,
                            patternPositions,
                            patternNormals,
                            patternIndices,
                            [1, 1, 1, safeAlpha],
                            materialOverride,
                            assetsDirectory,
                            `${flatMesh.expressID}_${i}_floor_pattern`,
                            productProjectionBounds,
                        );
                    }
                    if (nativePositions.length) {
                        const nativeDefinition: MaterialDefinition = {
                            kind: 'color',
                            rgb: [r, g, b],
                            roughness: 0.86,
                            metallic: 0,
                        };
                        addTrianglePrimitive(
                            doc,
                            buffer,
                            rootNode,
                            nativePositions,
                            nativeNormals,
                            nativeIndices,
                            [r, g, b, safeAlpha],
                            nativeDefinition,
                            assetsDirectory,
                            `${flatMesh.expressID}_${i}_slab_sides`,
                            productProjectionBounds,
                        );
                    }
                    continue;
                }

                const [finalR, finalG, finalB] = materialOverride ? materialOverride.rgb : [r, g, b];
                const materialTexturePath = materialOverride && (materialOverride.kind === 'fabric' || materialOverride.kind === 'texture')
                    ? resolveTexturePath(getMaterialTextureSource(materialOverride), assetsDirectory)
                    : null;
                const activeTexturePath = materialTexturePath;
                const defaultRepeat: [number, number] = defaultVisualSurfaceKind === 'floor' ? [0.62, 0.62] : [1, 1];
                const repeat = activeTexturePath ? getMaterialTextureRepeat(materialOverride!) : defaultRepeat;
                const expanded = activeTexturePath
                    ? duplicateTriangleVertices(positions, normals, indicesWASM)
                    : null;
                const renderPositions = expanded?.positions || positions;
                const renderNormals = expanded?.normals || normals;
                const renderIndices = expanded?.indices || new Uint32Array(indicesWASM);
                const uv = activeTexturePath
                    ? buildNormalizedSurfaceUVs(
                        renderPositions,
                        renderIndices,
                        repeat,
                        getMaterialUvRotation(materialOverride!),
                        productProjectionBounds,
                        generatedPatternPath ? materialOverride : null,
                    )
                    : buildBoxProjectedUVs(renderPositions, renderNormals, repeat);
                const indexAccessor = doc.createAccessor().setType(Accessor.Type.SCALAR).setArray(renderIndices).setBuffer(buffer);
                const positionAccessor = doc.createAccessor().setType(Accessor.Type.VEC3).setArray(renderPositions).setBuffer(buffer);
                const normalAccessor = doc.createAccessor().setType(Accessor.Type.VEC3).setArray(renderNormals).setBuffer(buffer);
                const uvAccessor = doc.createAccessor().setType(Accessor.Type.VEC2).setArray(uv).setBuffer(buffer);
                const textureBaseFactor = activeTexturePath
                    ? getIfcTextureBaseColorFactor(materialOverride!.rgb)
                    : [finalR, finalG, finalB] as [number, number, number];
                const material = doc.createMaterial(`Mat_${flatMesh.expressID}_${i}`)
                    .setBaseColorFactor([textureBaseFactor[0], textureBaseFactor[1], textureBaseFactor[2], safeAlpha])
                    .setDoubleSided(true)
                    .setRoughnessFactor(materialOverride?.roughness ?? 0.86)
                    .setMetallicFactor(materialOverride?.metallic ?? 0.0);

                if (defaultVisualSurfaceKind) {
                    const defaultTexture = getDefaultVisualTexture(doc, defaultVisualSurfaceKind, defaultVisualTextures);
                    if (defaultTexture) {
                        material.setBaseColorTexture(defaultTexture);
                        if (defaultVisualSurfaceKind === 'wall') texturedWallMeshes += 1;
                        if (defaultVisualSurfaceKind === 'floor') texturedFloorMeshes += 1;
                    }
                }

                if (activeTexturePath && materialOverride) {
                    material.setBaseColorTexture(createTexture(doc, activeTexturePath, `Tex_${materialOverride.texture?.id || flatMesh.expressID}_${i}`));
                }

                const primitive = doc.createPrimitive()
                    .setAttribute('POSITION', positionAccessor)
                    .setAttribute('NORMAL', normalAccessor)
                    .setAttribute('TEXCOORD_0', uvAccessor)
                    .setIndices(indexAccessor)
                    .setMaterial(material);
                const gltfMesh = doc.createMesh(`Mesh_${flatMesh.expressID}_${i}`).addPrimitive(primitive);
                const geometryNode = doc.createNode(`Geom_${flatMesh.expressID}_${i}`).setMesh(gltfMesh);
                rootNode.addChild(geometryNode);
            } finally {
                try { geometry.delete(); } catch {}
            }
        }
    });

    if (skippedIfcTypes.size) {
        const summary = Array.from(skippedIfcTypes.entries()).map(([typeName, count]) => `${typeName}=${count}`).join(', ');
        console.info(`[IFC Geometry] Excluded non-renderable semantic/cutter meshes: ${summary}`);
    }
    if (texturedWallMeshes || texturedFloorMeshes) {
        console.log(`[VisualMaterials] Applied subtle procedural finishes to ${texturedWallMeshes} IFC wall mesh(es) and ${texturedFloorMeshes} IFC floor mesh(es).`);
    }
    return rootNode;
}
