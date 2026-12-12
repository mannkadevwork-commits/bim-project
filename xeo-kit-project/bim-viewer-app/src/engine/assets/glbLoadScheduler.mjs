/**
 * Small FIFO semaphore used to bound concurrent GLB imports.
 *
 * GLTF import includes texture decoding and GPU resource creation. Restoring a
 * scene with many high-resolution GLBs in parallel can create a large CPU/GPU
 * allocation spike even when each asset is individually valid. This helper
 * lets AssetManager serialize those expensive imports while leaving transforms,
 * autosave and the rest of the editor asynchronous.
 */
export const createConcurrencyLimiter = (limit = 1) => {
  const safeLimit = Math.max(1, Math.floor(Number(limit) || 1));
  let activeCount = 0;
  const waiters = [];

  const createRelease = () => {
    let released = false;
    return () => {
      if (released) return;
      released = true;

      const next = waiters.shift();
      if (next) {
        // Hand the existing slot directly to the next waiter. activeCount does
        // not change, so the configured concurrency limit is never exceeded.
        next(createRelease());
      } else {
        activeCount = Math.max(0, activeCount - 1);
      }
    };
  };

  return {
    acquire() {
      return new Promise((resolve) => {
        if (activeCount < safeLimit) {
          activeCount += 1;
          resolve(createRelease());
          return;
        }
        waiters.push(resolve);
      });
    },
    getStats() {
      return { activeCount, queuedCount: waiters.length, limit: safeLimit };
    },
  };
};
