import test from 'node:test';
import assert from 'node:assert/strict';
import { createConcurrencyLimiter } from './glbLoadScheduler.mjs';

test('GLB limiter never exceeds its configured concurrency', async () => {
  const limiter = createConcurrencyLimiter(1);
  const releaseFirst = await limiter.acquire();
  const secondAcquired = limiter.acquire();
  assert.deepEqual(limiter.getStats(), { activeCount: 1, queuedCount: 1, limit: 1 });

  let secondRelease;
  const secondReady = secondAcquired.then((release) => { secondRelease = release; });
  releaseFirst();
  await secondReady;
  assert.deepEqual(limiter.getStats(), { activeCount: 1, queuedCount: 0, limit: 1 });

  secondRelease();
  assert.deepEqual(limiter.getStats(), { activeCount: 0, queuedCount: 0, limit: 1 });
});

test('GLB limiter hands slots to waiters in FIFO order', async () => {
  const limiter = createConcurrencyLimiter(1);
  const releaseFirst = await limiter.acquire();
  const order = [];
  const second = limiter.acquire().then((release) => { order.push('second'); return release; });
  const third = limiter.acquire().then((release) => { order.push('third'); return release; });

  releaseFirst();
  const releaseSecond = await second;
  assert.deepEqual(order, ['second']);
  releaseSecond();
  const releaseThird = await third;
  assert.deepEqual(order, ['second', 'third']);
  releaseThird();
  assert.deepEqual(limiter.getStats(), { activeCount: 0, queuedCount: 0, limit: 1 });
});

test('releasing the same GLB slot more than once is harmless', async () => {
  const limiter = createConcurrencyLimiter(1);
  const release = await limiter.acquire();
  release();
  release();
  assert.deepEqual(limiter.getStats(), { activeCount: 0, queuedCount: 0, limit: 1 });
});
