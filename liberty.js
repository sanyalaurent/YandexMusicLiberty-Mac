(() => {
  'use strict';
  const log = text => console.log('[YMLiberty] ' + text);
  const databases = [
    { name: 'Liberty', url: 'https://raw.githubusercontent.com/gagayhhad-tech/ym-liberty-db/refs/heads/main/list.json', tracks: Object.create(null), loading: false },
    { name: 'FckCensorData', url: 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/main/list.json', tracks: Object.create(null), loading: false },
    { name: 'FckCensorDataV2', url: 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/main/list_v2.json', format: 'storage-list', allowedTemplate: 'raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/%%', tracks: Object.create(null), loading: false },
    { name: 'FckCensorDataAdditional', url: 'https://raw.githubusercontent.com/seuyh/FckCensorDataAdditional/main/list_v2.json', format: 'storage-list', allowedTemplate: 'raw.githubusercontent.com/seuyh/FckCensorDataAdditional/refs/heads/main/tracks/%%', tracks: Object.create(null), loading: false },
    { name: 'FckCensorDataFork', url: 'https://raw.githubusercontent.com/d1343243423234/FckCensorData/main/list.json', tracks: Object.create(null), loading: false },
    { name: 'FckCensorDataKotzillac', url: 'https://raw.githubusercontent.com/kotzillac/FckCensorData/main/list.json', format: 'kotzillac', tracks: Object.create(null), loading: false },
    { name: 'FkCensorData', url: 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/main/list_v2.json', format: 'split-storage-list', tracks: Object.create(null), loading: false },
  ];
  const aliases = { '136947783': '145749448' };
  let tracks = Object.create(null);
  let metadataIndex = new Map();
  let ready = false;
  let cache = new Map();
  let pendingBuild = null;
  let rebuilding = false;
  let generation = 0;
  let indexedFingerprint = null;
  let initialDatabasesPending = databases.length;
  let finishStartup;
  let startupSettled = false;
  const startupReady = new Promise(resolve => {
    finishStartup = () => {
      if (startupSettled) return;
      startupSettled = true;
      resolve();
    };
    setTimeout(finishStartup, 4000);
  });

  function normalized(value) {
    return String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru-RU');
  }
  function keyFor(track) {
    if (!track || typeof track.title !== 'string' || !track.title.trim() || !Array.isArray(track.artists) || !track.artists.length || !Number.isFinite(track.durationMs)) return null;
    const artistIds = track.artists.map(artist => String(artist?.id ?? ''));
    if (artistIds.some(id => !/^\d+$/.test(id))) return null;
    artistIds.sort();
    return JSON.stringify([normalized(track.title), normalized(track.version), artistIds]);
  }
  function buildIndex(metadata, source) {
    const index = new Map();
    for (const track of metadata) {
      const key = keyFor(track);
      const url = source[String(track.id)];
      if (!key || !url) continue;
      const candidates = index.get(key) || [];
      candidates.push({ durationMs: track.durationMs, url });
      index.set(key, candidates);
    }
    return index;
  }
  async function fetchJson(url, timeoutMs = 8000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  async function fetchMetadata(ids, timeoutMs = 8000) {
    const query = new URLSearchParams({ trackIds: ids.join(','), removeDuplicates: 'false' });
    const payload = await fetchJson('https://api.music.yandex.net/tracks?' + query, timeoutMs);
    if (!Array.isArray(payload.result)) throw new Error('Invalid metadata');
    return payload.result;
  }
  const individualTracks = {
    '35699152': 'https://lmusic.kz/api/stream/72466',
    '40249951': 'https://lmusic.kz/api/stream/280999',
  };
  window.__YMLibertyGetTrackUrl = id => tracks[String(id)] || tracks[aliases[String(id)]] || individualTracks[String(id)] || null;
  function combinedTracks() {
    const combined = Object.create(null);
    for (let index = databases.length - 1; index >= 0; index--) {
      Object.assign(combined, databases[index].tracks);
    }
    return combined;
  }
  async function refreshDatabase(database) {
    if (database.loading) return;
    database.loading = true;
    try {
      const data = await fetchJson(database.url + '?t=' + Date.now());
      const next = Object.create(null);
      if (database.format === 'storage-list' || database.format === 'split-storage-list') {
        if (!Array.isArray(data.sources)) throw new Error('Invalid database');
        const allowedTemplate = database.allowedTemplate;
        for (const source of data.sources) {
          if (!source || !Array.isArray(source.tracksStorages)) continue;
          for (const storage of source.tracksStorages) {
            if (!storage || !Array.isArray(storage.trackIds)) continue;
            let template = storage.urlTemplate;
            if (database.format === 'split-storage-list') {
              if (typeof template !== 'string') continue;
              template = template.replace(/^https:\/\//, '');
              if (!/^raw\.githubusercontent\.com\/fcensor-data\/FkCensorData_[0-9]{2}\/refs\/heads\/main\/tracks\/%%$/.test(template)) continue;
            } else {
              if (template !== allowedTemplate && template !== 'https://' + allowedTemplate) continue;
              template = allowedTemplate;
            }
            for (const entry of storage.trackIds) {
              const trackId = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.id : entry;
              if (typeof trackId !== 'string' && !(typeof trackId === 'number' && Number.isSafeInteger(trackId))) continue;
              const id = String(trackId);
              if (!/^\d+$/.test(id)) continue;
              next[id] = 'https://' + template.replace('%%', id);
            }
          }
        }
      } else {
        if (!data.tracks || typeof data.tracks !== 'object' || Array.isArray(data.tracks)) throw new Error('Invalid database');
        for (const [id, url] of Object.entries(data.tracks)) {
          if (!/^\d+$/.test(id) || typeof url !== 'string') continue;
          if (database.format === 'kotzillac') {
            const allowedUrl = 'https://github.com/kotzillac/FckCensorData/raw/refs/heads/main/tracks/' + id;
            if (url === allowedUrl) next[id] = 'https://raw.githubusercontent.com/kotzillac/FckCensorData/main/tracks/' + id;
            continue;
          }
          try {
            const parsed = new URL(url);
            if (parsed.protocol === 'https:' && ['huggingface.co', 'raw.githubusercontent.com'].includes(parsed.hostname)) next[id] = url;
          } catch (_) {}
        }
      }
      database.tracks = next;
      tracks = combinedTracks();
      if (JSON.stringify(tracks) !== indexedFingerprint) scheduleIndex();
    } catch (error) { log(database.name + ' database error ' + String(error)); }
    finally {
      database.loading = false;
      if (!database.initialComplete) {
        database.initialComplete = true;
        initialDatabasesPending--;
        if (initialDatabasesPending === 0 && !rebuilding &&
            (Object.keys(tracks).length === 0 || (ready && JSON.stringify(tracks) === indexedFingerprint))) {
          finishStartup();
        }
      }
    }
  }
  function scheduleIndex() {
    clearTimeout(pendingBuild);
    pendingBuild = setTimeout(buildMetadataIndex, 500);
  }
  async function buildMetadataIndex() {
    if (rebuilding) return;
    rebuilding = true;
    const next = tracks;
    const fingerprint = JSON.stringify(next);
    const version = ++generation;
    ready = false;
    cache = new Map();
    try {
      const ids = Object.keys(next).filter(id => Number(id) <= 2147483647);
      const metadata = [];
      for (let offset = 0; offset < ids.length; offset += 400) {
        const batches = [];
        for (let i = offset; i < Math.min(offset + 400, ids.length); i += 100) batches.push(fetchMetadata(ids.slice(i, i + 100)));
        for (const batch of await Promise.all(batches)) metadata.push(...batch);
      }
      metadataIndex = buildIndex(metadata, next);
      indexedFingerprint = fingerprint;
      ready = true;
      cache = new Map();
      log('metadata indexed=' + metadata.length);
    } catch (error) { log('metadata error ' + String(error)); }
    finally {
      rebuilding = false;
      if (initialDatabasesPending === 0 && JSON.stringify(tracks) === fingerprint) finishStartup();
      if (JSON.stringify(tracks) !== fingerprint) scheduleIndex();
    }
  }
  function refresh() {
    for (const database of databases) refreshDatabase(database);
  }
  window.__YMLibertyResolve = async id => {
    id = String(id);
    if (!/^\d+$/.test(id)) return null;
    let direct = window.__YMLibertyGetTrackUrl(id);
    if (direct) return direct;
    if (!startupSettled) {
      await startupReady;
      direct = window.__YMLibertyGetTrackUrl(id);
      if (direct) return direct;
    }
    if (!ready || Number(id) > 2147483647) return null;
    if (cache.has(id)) return cache.get(id);
    const version = generation;
    const promise = (async () => {
      try {
        const [track] = await fetchMetadata([id], 2000);
        const key = keyFor(track);
        if (!key) return null;
        const candidates = (metadataIndex.get(key) || []).filter(entry => Math.abs(entry.durationMs - track.durationMs) <= 1000);
        if (candidates.length !== 1) return null;
        log('metadata replacement track=' + id);
        return candidates[0].url;
      } catch (_) {
        if (version === generation) cache.delete(id);
        return null;
      }
    })();
    cache.set(id, promise);
    return promise;
  };
  log('provider lookup installed');
  refresh();
  setInterval(refresh, 30000);
})();
