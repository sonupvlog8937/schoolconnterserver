const MAX_ENTRIES = 500;
const store = new Map();
let hits = 0;
let misses = 0;

function pruneExpired() {
  const now = Date.now();
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) {
      store.delete(k);
    }
  }
}

function get(key) {
  const entry = store.get(key);
  if (!entry) {
    misses += 1;
    return undefined;
  }
  if (entry.expiresAt <= Date.now()) {
    store.delete(key);
    misses += 1;
    return undefined;
  }
  hits += 1;
  return entry.value;
}

function set(key, value, ttlSeconds = 60) {
  if (store.size >= MAX_ENTRIES) {
    pruneExpired();
    if (store.size >= MAX_ENTRIES) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) store.delete(oldestKey);
    }
  }
  store.set(key, {
    value,
    expiresAt: Date.now() + Math.max(1, Number(ttlSeconds)) * 1000,
  });
}

function del(key) {
  return store.delete(key);
}

function delByPrefix(prefix) {
  let removed = 0;
  for (const k of store.keys()) {
    if (k.startsWith(prefix)) {
      store.delete(k);
      removed += 1;
    }
  }
  return removed;
}

function clear() {
  store.clear();
  hits = 0;
  misses = 0;
}

function stats() {
  pruneExpired();
  return {
    size: store.size,
    maxEntries: MAX_ENTRIES,
    hits,
    misses,
    hitRate: hits + misses > 0 ? Math.round((hits / (hits + misses)) * 1000) / 10 : 0,
  };
}

module.exports = { get, set, del, delByPrefix, clear, stats };
