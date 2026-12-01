/* db.js — IndexedDB PDF Vault & LocalStorage State Layer */

const VellumDB = (() => {
  const DB_NAME = 'VellumOfflineVault_v1';
  const STORE_NAME = 'pdfFiles';
  const STORAGE_KEY = 'vellum_app_state_v1';

  let dbInstance = null;

  function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = (e) => {
        dbInstance = e.target.result;
        resolve(dbInstance);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function savePdfBinary(id, arrayBuffer) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ id, buffer: arrayBuffer });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getPdfBinary(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result ? req.result.buffer : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function deletePdfBinary(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function defaultState() {
    return {
      currentUserId: null,
      theme: 'cream',
      soundEnabled: true,
      users: {
        guest: {
          id: 'guest',
          username: 'guest',
          password: '',
          name: 'Guest Reader',
          avatar: '🦉',
          bio: 'Exploring one page at a time.',
          dailyGoal: 20,
          dailyLog: {},
          books: []
        }
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      return { ...defaultState(), ...JSON.parse(raw) };
    } catch {
      return defaultState();
    }
  }

  function saveState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function getTodayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  return {
    openDB,
    savePdfBinary,
    getPdfBinary,
    deletePdfBinary,
    loadState,
    saveState,
    getTodayKey
  };
})();