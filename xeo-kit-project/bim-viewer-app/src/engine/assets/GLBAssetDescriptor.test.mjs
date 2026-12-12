import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { clearGLBDescriptorCache, inspectGLBSource } from './GLBAssetDescriptor.js';

const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

const makeTestGLB = ({ includePositionBounds = true } = {}) => {
  const positionAccessor = {
    componentType: 5126,
    count: 3,
    type: 'VEC3',
    bufferView: 0,
    ...(includePositionBounds ? { min: [0, 0, 0], max: [1, 2, 3] } : {}),
  };
  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [positionAccessor],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
  };

  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadding = (4 - (json.length % 4)) % 4;
  if (jsonPadding) json = Buffer.concat([json, Buffer.alloc(jsonPadding, 0x20)]);

  const bin = Buffer.alloc(36);
  const totalLength = 12 + 8 + json.length + 8 + bin.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(GLB_MAGIC, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(json.length, 0);
  jsonHeader.writeUInt32LE(JSON_CHUNK, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.writeUInt32LE(BIN_CHUNK, 4);

  return Buffer.concat([header, jsonHeader, json, binHeader, bin]);
};

const withGLBServer = async (glb, { supportRanges = true } = {}, run) => {
  let requestCount = 0;
  const server = createServer((request, response) => {
    requestCount += 1;
    const range = request.headers.range;
    if (supportRanges && range) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = Math.min(Number(match[2]), glb.length - 1);
        response.writeHead(206, {
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${glb.length}`,
          'Content-Length': end - start + 1,
          'Content-Type': 'model/gltf-binary',
        });
        response.end(glb.subarray(start, end + 1));
        return;
      }
    }

    response.writeHead(200, {
      'Content-Length': glb.length,
      'Content-Type': 'model/gltf-binary',
    });
    response.end(glb);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}/asset.glb`, () => requestCount);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    clearGLBDescriptorCache();
  }
};

test('descriptor reads only GLB header and JSON when byte ranges and POSITION bounds are available', async () => {
  const glb = makeTestGLB();
  await withGLBServer(glb, { supportRanges: true }, async (url, getRequestCount) => {
    const descriptor = await inspectGLBSource(url);
    assert.equal(descriptor.descriptorReadMode, 'json-range');
    assert.equal(descriptor.bytes, glb.length);
    assert.deepEqual(descriptor.bounds.min, [0, 0, 0]);
    assert.deepEqual(descriptor.bounds.max, [1, 2, 3]);
    assert.equal(getRequestCount(), 2);
  });
});

test('descriptor falls back to one full response when the server ignores Range', async () => {
  const glb = makeTestGLB();
  await withGLBServer(glb, { supportRanges: false }, async (url, getRequestCount) => {
    const descriptor = await inspectGLBSource(url);
    assert.equal(descriptor.descriptorReadMode, 'full-file-fallback');
    assert.equal(descriptor.bytes, glb.length);
    assert.equal(getRequestCount(), 1);
  });
});

test('descriptor downloads the full GLB when POSITION accessors omit min/max', async () => {
  const glb = makeTestGLB({ includePositionBounds: false });
  await withGLBServer(glb, { supportRanges: true }, async (url, getRequestCount) => {
    const descriptor = await inspectGLBSource(url);
    assert.equal(descriptor.descriptorReadMode, 'full-file-fallback');
    assert.equal(descriptor.bytes, glb.length);
    assert.equal(getRequestCount(), 3);
  });
});
