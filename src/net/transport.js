// Two interchangeable backends with the same tiny API:
//   watch(code, cb) -> unsubscribe      create(code, room)
//   get(code) -> room | null            setPath(code, 'a/b/c', value)
//   transact(code, fn) -> committed?    fn(room) returns the new room, or undefined to abort
//
// firebaseTransport: Firebase Realtime Database, for two devices anywhere.
// localTransport:    localStorage, for two tabs of one browser (no setup needed).

export async function firebaseTransport(firebaseConfig) {
  const { initializeApp } = await import('firebase/app');
  const { getDatabase, ref, onValue, get, set, runTransaction, serverTimestamp } = await import('firebase/database');
  const app = initializeApp(firebaseConfig);
  const db = getDatabase(app);
  const roomRef = (code, path = '') => ref(db, `rooms/${code}${path ? '/' + path : ''}`);
  return {
    kind: 'firebase',
    watch(code, cb) {
      return onValue(roomRef(code), (snap) => cb(snap.val()));
    },
    async get(code) {
      return (await get(roomRef(code))).val();
    },
    async create(code, room) {
      await set(roomRef(code), { ...room, createdAt: serverTimestamp() });
    },
    async setPath(code, path, value) {
      await set(roomRef(code, path), value);
    },
    async transact(code, fn) {
      const res = await runTransaction(roomRef(code), (room) => {
        if (!room) return room; // cache not warm yet; Firebase retries with the server value
        return fn(room);
      });
      return res.committed;
    },
  };
}

export function localTransport() {
  const key = (code) => `sc:room:${code}`;
  const listeners = new Map();
  const read = (code) => JSON.parse(localStorage.getItem(key(code)) || 'null');
  const write = (code, room) => {
    // JSON round-trip mimics Firebase dropping undefined values.
    localStorage.setItem(key(code), JSON.stringify(room));
    (listeners.get(code) || []).forEach((cb) => cb(read(code)));
  };
  window.addEventListener('storage', (e) => {
    const code = e.key?.startsWith('sc:room:') && e.key.slice(8);
    if (code) (listeners.get(code) || []).forEach((cb) => cb(read(code)));
  });
  return {
    kind: 'local',
    watch(code, cb) {
      const list = listeners.get(code) || [];
      list.push(cb);
      listeners.set(code, list);
      queueMicrotask(() => cb(read(code)));
      return () => listeners.set(code, (listeners.get(code) || []).filter((x) => x !== cb));
    },
    async get(code) {
      return read(code);
    },
    async create(code, room) {
      write(code, { ...room, createdAt: Date.now() });
    },
    async setPath(code, path, value) {
      const room = read(code);
      if (!room) return;
      const parts = path.split('/');
      let o = room;
      for (const p of parts.slice(0, -1)) o = o[p] ??= {};
      o[parts.at(-1)] = value;
      write(code, room);
    },
    async transact(code, fn) {
      const room = read(code);
      if (!room) return false;
      const next = fn(structuredClone(room));
      if (next === undefined) return false;
      write(code, next);
      return true;
    },
  };
}
