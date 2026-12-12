import test from 'node:test';
import assert from 'node:assert/strict';
import {
  restoreHybridGLBProxy,
  suppressHybridGLBProxy,
} from './hybridGLBProxyVisibility.mjs';

test('suppresses the native proxy without changing visibility or pickability', () => {
  const child = { opacity: 0.8, visible: true, pickable: true };
  const model = {
    opacity: 1,
    visible: true,
    pickable: true,
    objects: { chair: child },
  };

  assert.equal(suppressHybridGLBProxy(model), true);
  assert.equal(model.opacity, 0);
  assert.equal(child.opacity, 0);
  assert.equal(model.visible, true);
  assert.equal(model.pickable, true);
  assert.equal(child.visible, true);
  assert.equal(child.pickable, true);
  assert.equal(model._hciHybridProxySuppressed, true);
});

test('reapplying after xeokit creates child entities captures and hides late entities', () => {
  const child = { opacity: 0.55, visible: true, pickable: true };
  const model = { opacity: 1, visible: true, pickable: true, objects: {} };

  assert.equal(suppressHybridGLBProxy(model), true);
  model.objects.chair = child;
  assert.equal(suppressHybridGLBProxy(model), true);
  assert.equal(child.opacity, 0);

  assert.equal(restoreHybridGLBProxy(model), true);
  assert.equal(model.opacity, 1);
  assert.equal(child.opacity, 0.55);
  assert.equal(model.visible, true);
  assert.equal(child.visible, true);
});

test('restores model and child alpha values after a native fallback', () => {
  const child = { opacity: 0.65 };
  const model = { opacity: 0.9, objects: { table: child } };

  assert.equal(suppressHybridGLBProxy(model), true);
  assert.equal(restoreHybridGLBProxy(model), true);
  assert.equal(model.opacity, 0.9);
  assert.equal(child.opacity, 0.65);
  assert.equal(model._hciHybridProxySuppressed, false);
  assert.equal(Object.hasOwn(model, '_hciHybridProxyOpacityState'), false);
});

test('restoring an unsuppressed model is a safe no-op', () => {
  const model = { opacity: 1 };
  assert.equal(restoreHybridGLBProxy(model), false);
  assert.equal(model.opacity, 1);
});
