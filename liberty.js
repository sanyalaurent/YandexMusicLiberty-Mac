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
    { name: 'Mag1c3R', url: 'https://raw.githubusercontent.com/Mag1c3R/Yandex-Music-UnCensored-Data/main/extra.json', format: 'storage-list', allowedTemplate: 'raw.githubusercontent.com/Mag1c3R/Yandex-Music-UnCensored-Tracks/refs/heads/main/tracks/%%.mp3', tracks: Object.create(null), loading: false },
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
  window.__YMLibertyGetExactTrackUrl = id => tracks[String(id)] || individualTracks[String(id)] || null;
  window.__YMLibertyWaitForTrackIndex = () => startupReady;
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

// Restoration logic adapted from F_ckCensor, Copyright (c) 2026 S4YN3X, MIT License.
(() => {
  'use strict';
  const api = 'https://api.music.yandex.net';
  const manifestUrl = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/main/list_v2.json';
  const originalFetch = window.fetch;
  const originalJson = Response.prototype.json;
  let albums = new Map();
  let tracks = new Map();
  let byArtist = new Map();
  let artistNames = new Map();
  let mixedCandidates = new Map();
  const verifiedAlbums = new Map();
  const recoveredTracks = new Map();
  const checkedAudio = new Map();
  const artistCache = new Map();
  let initialized = false;
  let primaryData = { sources: [] };
  let magSources = [];
  let extraAlbums = [];
  let localAlbums = [];
  // Locally curated, identity-matched recordings; audio allowlist is exact, not a wildcard.
  const localCatalog = [
{
  "id": "989000000400",
  "title": "Кооператив «Лебединое озеро»",
  "artist": "Noize MC",
  "artist_id": "160970",
  "year": "2023",
  "releaseDate": "2023-04-14T00:00:00Z",
  "cover": "is1-ssl.mzstatic.com/image/thumb/Music116/v4/10/77/8f/10778f1b-9ca4-7b68-8a50-3794e04eb3f5/0.jpg/%%bb.jpg",
  "tracks": [
    {
      "id": "989000000401",
      "title": "Кооператив «Лебединое озеро»",
      "audioUrl": "https://cdn.livemuz.com/music/tracks/269517/kooperativ-lebedinoe-ozero.mp3",
      "verifiedDurationMs": 188248
    }
  ]
},
{
  "id": "989000000300",
  "title": "Голубая луна",
  "artist": "Борис Моисеев",
  "artist_id": "41217",
  "year": "2013",
  "releaseDate": "2013-07-20T12:00:00Z",
  "cover": "is1-ssl.mzstatic.com/image/thumb/Music126/v4/22/62/34/22623430-ab57-ba10-f16c-559fa3d0ff93/65d4e7cb-6bea-49c4-b4a3-f86ab7ba01eb.jpg/%%bb.jpg",
  "tracks": [
    {
      "id": "989000000301",
      "title": "Голубая луна (feat. Николай Трубач)",
      "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjI3LzI0Mi8zNjI3MjQyLm1wMw==",
      "verifiedDurationMs": 275750
    }
  ]
},
  {
    "id": "989000000001",
    "title": "ОЙДА",
    "artist": "Oxxxymiron",
    "artist_id": "249991",
    "year": "2022",
    "releaseDate": "2022-09-16T07:00:00Z",
    "cover": "is1-ssl.mzstatic.com/image/thumb/Music122/v4/fc/b6/9f/fcb69f0f-8df5-ea24-1572-6b2ebe40da3f/0.jpg/%%bb.jpg",
    "tracks": [
      {
        "id": "989000000002",
        "title": "ОЙДА",
        "audioUrl": "https://lmusic.kz/api/stream/93402",
        "verifiedDurationMs": 142588
      }
    ]
  },
  {
    "id": "989000000100",
    "title": "ДО ТОГО КАК СТАЛ ИЗВЕСТЕН",
    "artist": "MORGENSHTERN",
    "artist_id": "5781113",
    "year": "2018",
    "releaseDate": "2018-10-01T07:00:00Z",
    "cover": "is1-ssl.mzstatic.com/image/thumb/Music124/v4/c4/da/7a/c4da7adb-f032-a09e-a898-4825398c1d10/cover.jpg/%%bb.jpg",
    "tracks": [
      {
        "id": "989000000101",
        "title": "Привет я Алишер",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4Ny8zNTc3NDg3Lm1wMw==",
        "verifiedDurationMs": 151536
      },
      {
        "id": "989000000102",
        "title": "Я пиздатый",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4OC8zNTc3NDg4Lm1wMw==",
        "verifiedDurationMs": 113554
      },
      {
        "id": "989000000103",
        "title": "Если я спал с тобой",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4OS8zNTc3NDg5Lm1wMw==",
        "verifiedDurationMs": 215954
      },
      {
        "id": "989000000104",
        "title": "Мы так молоды",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5MC8zNTc3NDkwLm1wMw==",
        "verifiedDurationMs": 157048
      },
      {
        "id": "989000000105",
        "title": "Кисоньке",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5MS8zNTc3NDkxLm1wMw==",
        "verifiedDurationMs": 168751
      },
      {
        "id": "989000000106",
        "title": "Братосын",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Mi8zNTc3NDkyLm1wMw==",
        "verifiedDurationMs": 201744
      },
      {
        "id": "989000000107",
        "title": "Пиво и скейтборд",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5My8zNTc3NDkzLm1wMw==",
        "verifiedDurationMs": 215536
      },
      {
        "id": "989000000108",
        "title": "Молодость",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5NC8zNTc3NDk0Lm1wMw==",
        "verifiedDurationMs": 133224
      },
      {
        "id": "989000000109",
        "title": "Я хороший",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5NS8zNTc3NDk1Lm1wMw==",
        "verifiedDurationMs": 181446
      },
      {
        "id": "989000000110",
        "title": "Когда буду умирать",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Ni8zNTc3NDk2Lm1wMw==",
        "verifiedDurationMs": 243043
      },
      {
        "id": "989000000111",
        "title": "Сон",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Ny8zNTc3NDk3Lm1wMw==",
        "verifiedDurationMs": 191974
      },
      {
        "id": "989000000112",
        "title": "Я бы хотел",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5OC8zNTc3NDk4Lm1wMw==",
        "verifiedDurationMs": 159530
      },
      {
        "id": "989000000113",
        "title": "Танцуй",
        "audioUrl": "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5OS8zNTc3NDk5Lm1wMw==",
        "verifiedDurationMs": 224549
      }
    ]
  },
  {
    "id": "989000000200",
    "title": "Улыбнись, дурак!",
    "artist": "MORGENSHTERN",
    "artist_id": "5781113",
    "year": "2018",
    "releaseDate": "2018-12-12T08:00:00Z",
    "cover": "is1-ssl.mzstatic.com/image/thumb/Music124/v4/6e/cd/09/6ecd092e-7a3a-2b70-b25f-1138e34ebdb5/cover.jpg/%%bb.jpg",
    "tracks": [
      {
        "id": "989000000201",
        "title": "Улыбнись, дурак!",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0NC8zNjE3MzQ0Lm1wMw==",
        "verifiedDurationMs": 75207
      },
      {
        "id": "989000000202",
        "title": "Буду твоей пальмой!",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0MC8zNjE3MzQwLm1wMw==",
        "verifiedDurationMs": 194090
      },
      {
        "id": "989000000203",
        "title": "So High!",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzMzOS8zNjE3MzM5Lm1wMw==",
        "verifiedDurationMs": 185260
      },
      {
        "id": "989000000204",
        "title": "Пам Пам Пам!",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0Mi8zNjE3MzQyLm1wMw==",
        "verifiedDurationMs": 142759
      },
      {
        "id": "989000000205",
        "title": "Вечный сон",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0MS8zNjE3MzQxLm1wMw==",
        "verifiedDurationMs": 205714
      },
      {
        "id": "989000000206",
        "title": "Первый раз",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0My8zNjE3MzQzLm1wMw==",
        "verifiedDurationMs": 271778
      },
      {
        "id": "989000000207",
        "title": "Зеленоглазые деффки!",
        "audioUrl": "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzMyMy8zNjE3MzIzLm1wMw==",
        "verifiedDurationMs": 205035
      }
    ]
  }
];
  const localAllowedUrls = new Set([
  "https://cdn.livemuz.com/music/tracks/269517/kooperativ-lebedinoe-ozero.mp3",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjI3LzI0Mi8zNjI3MjQyLm1wMw==",
  "https://lmusic.kz/api/stream/93402",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4Ny8zNTc3NDg3Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4OC8zNTc3NDg4Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ4OS8zNTc3NDg5Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5MC8zNTc3NDkwLm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5MS8zNTc3NDkxLm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Mi8zNTc3NDkyLm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5My8zNTc3NDkzLm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5NC8zNTc3NDk0Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5NS8zNTc3NDk1Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Ni8zNTc3NDk2Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5Ny8zNTc3NDk3Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5OC8zNTc3NDk4Lm1wMw==",
  "https://dl3s5.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNTc3LzQ5OS8zNTc3NDk5Lm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0NC8zNjE3MzQ0Lm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0MC8zNjE3MzQwLm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzMzOS8zNjE3MzM5Lm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0Mi8zNjE3MzQyLm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0MS8zNjE3MzQxLm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzM0My8zNjE3MzQzLm1wMw==",
  "https://dl3s4.hitparad.fm/aHR0cDovL2YubXAzcG9pc2submV0L21wMy8wMDMvNjE3LzMyMy8zNjE3MzIzLm1wMw=="
]);
  let extraUrls = new Map();
  const mediaCache = new Map();
  const sourceUrl = 'https://raw.githubusercontent.com/Sup4ik-cmd/ymc-replacements/main/manifest.json';
  const mediaRoot = 'https://raw.githubusercontent.com/Sup4ik-cmd/ymc-replacements/main/tracks/';
  const previousUrl = window.__YMLibertyGetTrackUrl;
  window.__YMLibertyGetTrackUrl = id => extraUrls.get(String(id)) || previousUrl?.(id) || null;
  let extraLoading = false;

  function verifiedDuration(url) {
    const cached = mediaCache.get(url);
    if (cached && cached.until > Date.now()) return cached.value;
    const value = new Promise(resolve => {
      let audio, timer, finished = false;
      const done = duration => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (audio) { audio.onloadedmetadata = null; audio.onerror = null; audio.removeAttribute('src'); audio.load(); }
        mediaCache.set(url, { value: Promise.resolve(duration), until: Date.now() + (duration ? 1800000 : 60000) });
        resolve(duration);
      };
      try {
        audio = document.createElement('audio');
        audio.preload = 'metadata';
        audio.crossOrigin = 'anonymous';
        audio.onloadedmetadata = () => {
          const ms = Math.round(audio.duration * 1000);
          done(Number.isFinite(ms) && ms >= 1000 && ms <= 3600000 ? ms : null);
        };
        audio.onerror = () => done(null);
        timer = setTimeout(() => done(null), 15000);
        audio.src = url;
        audio.load();
      } catch (_) { done(null); }
    });
    mediaCache.set(url, { value, until: Date.now() + 15000 });
    return value;
  }
  async function refreshLocal() {
    const jobs = localCatalog.flatMap(a => a.tracks);
    const durations = new Map();
    let index = 0;
    await Promise.all(Array.from({length: Math.min(4, jobs.length)}, async () => {
      while (index < jobs.length) {
        const track = jobs[index++];
        if (!localAllowedUrls.has(track.audioUrl)) continue;
        const duration = await verifiedDuration(track.audioUrl);
        if (duration && Math.abs(duration - track.verifiedDurationMs) <= 4000) durations.set(track.id, duration);
      }
    }));
    const accepted = localCatalog.filter(a => a.tracks.every(t => durations.has(t.id))).map(a => ({...a, tracks: a.tracks.map(t => ({...t, durationMs: durations.get(t.id)}))}));
    // A transient source outage must not silently remove previously available releases.
    for (const previous of localAlbums) if (!accepted.some(a => a.id === previous.id)) accepted.push(previous);
    localAlbums = accepted;
    buildState(primaryData);
  }
  async function refreshExtra() {
    if (extraLoading) return;
    extraLoading = true;
    try {
      const response = await originalFetch(sourceUrl + '?t=' + Date.now(), { credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await originalJson.call(response);
      await Promise.race([initialization, new Promise(resolve => setTimeout(resolve, 4000))]);
      if (!Array.isArray(data.albums) || data.albums.length > 1000) throw new Error('invalid album list');
      const candidates = [];
      const albumIds = new Set(), trackIds = new Set();
      for (const a of data.albums) {
        const id = String(a?.id || ''), artistId = String(a?.artist_id || '');
        if (!/^990[0-9]{9}$/.test(id) || albumIds.has(id) || !/^[0-9]{1,10}$/.test(artistId) || typeof a.title !== 'string' || !a.title.trim() || a.title.length > 200 || typeof a.artist !== 'string' || !a.artist.trim() || a.artist.length > 200 || !/^(19|20)[0-9]{2}$/.test(String(a.year)) || !Array.isArray(a.tracks) || !a.tracks.length || a.tracks.length > 100) continue;
        if ((byArtist.get(artistId) || []).some(existing => !existing.startsWith('990') && !existing.startsWith('989') && normalizedName(albums.get(existing)?.title) === normalizedName(a.title))) continue;
        const cover = String(a.cover || '');
        if (!/^t2\.genius\.com\/unsafe\/%%\/https%3A%2F%2Fimages\.genius\.com%2F[0-9a-f]{32}\.1000x1000x1\.(?:jpg|png)$/i.test(cover)) continue;
        const ids = new Set();
        const valid = a.tracks.every(t => {
          const tid = String(t?.id || ''), file = String(t?.file || '');
          if (!/^990[0-9]{9}$/.test(tid) || !/^[0-9]{1,15}$/.test(file) || ids.has(tid) || trackIds.has(tid) || typeof t.title !== 'string' || !t.title.trim() || t.title.length > 200) return false;
          ids.add(tid); return true;
        });
        if (!valid) continue;
        albumIds.add(id); for (const tid of ids) trackIds.add(tid);
        candidates.push(a);
      }
      const jobs = [];
      for (const a of candidates) for (const t of a.tracks) jobs.push(t);
      if (jobs.length > 500) throw new Error('too many tracks');
      let index = 0;
      const durations = new Map();
      await Promise.all(Array.from({length: Math.min(4, jobs.length)}, async () => {
        while (index < jobs.length) {
          const track = jobs[index++];
          const duration = await verifiedDuration(mediaRoot + track.file);
          durations.set(String(track.id), duration);
        }
      }));
      const accepted = candidates.filter(a => a.tracks.every(t => durations.get(String(t.id)))).map(a => ({...a, tracks: a.tracks.map(t => ({...t, durationMs: durations.get(String(t.id))}))}));
      // Keep a previously verified album on transient media failure only while its source identity stays the same.
      for (const old of extraAlbums) {
        const current = candidates.find(a => String(a.id) === String(old.id));
        if (!current || accepted.some(a => String(a.id) === String(old.id))) continue;
        if (current.title === old.title && String(current.artist_id) === String(old.artist_id) && current.tracks.length === old.tracks.length && current.tracks.every((t, i) => String(t.id) === String(old.tracks[i].id) && String(t.file) === String(old.tracks[i].file) && t.title === old.tracks[i].title)) accepted.push(old);
      }
      extraAlbums = accepted;
      if (primaryData) buildState(primaryData);
    } catch (error) { console.log('[YMLiberty] additional metadata error ' + String(error)); }
    finally { extraLoading = false; }
  }

  function bodyOf(data) {
    return data && typeof data === 'object' && !Array.isArray(data) && 'result' in data ? data.result : data;
  }
  function asResponse(url, data, raw) {
    const response = new Response(JSON.stringify(raw ? data : { invocationInfo: {}, result: data }), { status: 200, headers: { 'content-type': 'application/json' } });
    Object.defineProperty(response, 'url', { value: url });
    return response;
  }
  function idOf(value) {
    return String(value && typeof value === 'object' ? value.id : value).split(':')[0];
  }
  function buildState(data) {
    const nextAlbums = new Map();
    const nextTracks = new Map();
    const nextArtists = new Map();
    const nextNames = new Map();
    const nextMixed = new Map();
    for (const source of [...(Array.isArray(data.sources) ? data.sources : []), ...magSources]) {
      const durations = new Map();
      const audioUrls = new Map();
      for (const storage of source.tracksStorages || []) {
        const templateKey = String(storage.urlTemplate || '').replace(/^https:\/\//, '');
        if (!/^raw\.githubusercontent\.com\/fcensor-data\/FkCensorData_[0-9]{2}\/refs\/heads\/main\/tracks\/%%$/.test(templateKey) && templateKey !== 'raw.githubusercontent.com/Mag1c3R/Yandex-Music-UnCensored-Tracks/refs/heads/main/tracks/%%.mp3') continue;
        for (const item of storage.trackIds || []) {
          const id = idOf(item);
          if (/^\d+$/.test(id)) {
            durations.set(id, typeof item === 'object' ? item.durationMs : undefined);
            const template = String(storage.urlTemplate).replace(/^https:\/\//, '');
            audioUrls.set(id, 'https://' + template.replace('%%', id));
          }
        }
      }
      for (const [id, album] of Object.entries(source.albums || {})) {
        if (!/^\d+$/.test(id) || !album || !Array.isArray(album.volumes) || !album.volumes.length) continue;
        const completeIdentity = typeof album.title === 'string' && album.title.trim() && Array.isArray(album.artists) && album.artists.length;
        if (!completeIdentity && (album.title || (Array.isArray(album.artists) && album.artists.length) || Number(id) >= 2000000000)) continue;
        // For metadata-free source albums, the live Yandex response provides the album identity.
        // Synthetic albums require complete, playable synthetic tracks. Existing albums stay untouched.
        const entries = album.volumes.flat().map(idOf);
        if (!entries.length) continue;
        if (Number(id) < 2000000000) {
          const replacements = new Map();
          for (const trackId of entries) {
            const record = source.tracks?.[trackId];
            const url = audioUrls.get(trackId);
            if (record?.title && url && Number.isFinite(durations.get(trackId)) && (completeIdentity || (Number(trackId) >= 600000001000000 && Array.isArray(record.artists) && record.artists.length && record.artists.every(a => /^\d+$/.test(String(a?.id || '')))))) {
              replacements.set(trackId, { ...record, durationMs: durations.get(trackId), albumId: id, url });
            }
          }
          if (replacements.size && !nextMixed.has(id)) nextMixed.set(id, { album, replacements });
        }
        if (!completeIdentity) continue;
        if (entries.some(trackId => Number(trackId) < 600000001000000 || !durations.has(trackId) || !source.tracks?.[trackId]?.title)) continue;
        nextAlbums.set(id, album);
        for (const artist of album.artists) {
          if (!artist || !/^\d+$/.test(String(artist.id))) continue;
          const key = String(artist.id);
          if (!nextArtists.has(key)) nextArtists.set(key, []);
          nextArtists.get(key).push(id);
          if (artist.name) nextNames.set(key, artist.name);
        }
        for (const trackId of entries) nextTracks.set(trackId, { ...source.tracks[trackId], durationMs: durations.get(trackId), albumId: id });
      }
    }
    const nextUrls = new Map();
    for (const a of [...extraAlbums, ...localAlbums]) {
      const id = String(a.id), artistId = String(a.artist_id);
      if (nextAlbums.has(id) || a.tracks.some(t => nextTracks.has(String(t.id)))) continue;
      if ((nextArtists.get(artistId) || []).some(existing => normalizedName(nextAlbums.get(existing)?.title) === normalizedName(a.title))) continue;
      const artist = { id: Number(artistId), name: a.artist, various: false, composer: false };
      nextAlbums.set(id, {title: a.title, artists: [artist], releaseDate: a.releaseDate || a.year + '-01-01T00:00:00.000Z', coverUri: a.cover, volumes: [a.tracks.map(t => ({id: String(t.id)}))]});
      if (!nextArtists.has(artistId)) nextArtists.set(artistId, []);
      nextArtists.get(artistId).push(id); nextNames.set(artistId, a.artist);
      for (const t of a.tracks) {
        const tid = String(t.id);
        nextTracks.set(tid, {title: t.title, artists: [artist], durationMs: t.durationMs, albumId: id});
        nextUrls.set(tid, t.audioUrl || mediaRoot + t.file);
      }
    }
    extraUrls = nextUrls;
    albums = nextAlbums;
    tracks = nextTracks;
    byArtist = nextArtists;
    artistNames = nextNames;
    mixedCandidates = nextMixed;
    for (const [albumId, verified] of verifiedAlbums) {
      const candidate = mixedCandidates.get(albumId);
      if (!candidate || !compatibleAlbum(candidate, verified.api)) {
        verifiedAlbums.delete(albumId);
        for (const [trackId, track] of recoveredTracks) if (track.albumId === albumId) recoveredTracks.delete(trackId);
        continue;
      }
      verified.source = candidate.album;
      for (const [trackId, track] of recoveredTracks) {
        if (track.albumId !== albumId) continue;
        const current = candidate.replacements.get(trackId);
        if (current && compatibleTrack(candidate, verified.api, current)) recoveredTracks.set(trackId, current);
        else recoveredTracks.delete(trackId);
      }
    }
    console.log('[YMLiberty] restore albums=' + albums.size + ' tracks=' + tracks.size);
  }
  async function refresh() {
    try {
      const response = await originalFetch(manifestUrl + '?t=' + Date.now(), { credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      primaryData = await originalJson.call(response);
      buildState(primaryData);
    } catch (error) {
      console.log('[YMLiberty] restore metadata error ' + String(error));
    } finally { initialized = true; }
  }
  async function refreshMagSources() {
    try {
      const url = 'https://raw.githubusercontent.com/Mag1c3R/Yandex-Music-UnCensored-Data/main/extra.json';
      const response = await originalFetch(url + '?t=' + Date.now(), { credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await originalJson.call(response);
      if (!Array.isArray(data.sources) || data.sources.length > 10) throw new Error('invalid sources');
      magSources = data.sources;
      buildState(primaryData);
    } catch (error) { console.log('[YMLiberty] additional catalog error ' + String(error)); }
  }
  refreshMagSources();
  setInterval(refreshMagSources, 300000);
  const initialization = refresh();
  setInterval(refresh, 300000);
  refreshExtra();
  refreshLocal();
  setInterval(refreshExtra, 300000);
  setInterval(refreshLocal, 300000);
  async function waitForMetadata() {
    if (!initialized) await Promise.race([initialization, new Promise(resolve => setTimeout(resolve, 4000))]);
  }
  function albumDto(id, withTracks, rich) {
    const verified = verifiedAlbums.get(String(id));
    const album = albums.get(String(id)) || (verified ? { ...verified.source, ...verified.api, volumes: verified.source.volumes } : null);
    if (!album) return null;
    const count = album.volumes.reduce((total, volume) => total + volume.length, 0);
    const result = {
      id: Number(id), title: album.title, type: count === 1 ? 'single' : 'album', metaType: 'music',
      year: new Date(album.releaseDate).getFullYear(), releaseDate: album.releaseDate,
      coverUri: album.coverUri || '', ogImage: album.coverUri || '', artists: album.artists,
      labels: [], trackCount: count, available: true, availableForPremiumUsers: true,
      availableForMobile: true, availablePartially: false, likesCount: 0, recent: false,
      veryImportant: false, bests: [], disclaimers: [], genre: '', sortOrder: 'asc',
    };
    if (verified) Object.assign(result, verified.api, { id: Number(id), title: verified.api.title, artists: verified.api.artists });
    delete result.volumes;
    if (withTracks) result.volumes = album.volumes.map(volume => volume.map(item => rich ? trackDto(idOf(item)) : { id: Number(idOf(item)) }));
    return result;
  }
  function trackDto(id) {
    const track = tracks.get(String(id)) || recoveredTracks.get(String(id));
    if (!track) return null;
    const album = albumDto(track.albumId, false, false);
    const sourceAlbum = albums.get(track.albumId) || verifiedAlbums.get(track.albumId)?.source;
    if (!sourceAlbum) return null;
    const volumeIndex = sourceAlbum.volumes.findIndex(volume => volume.some(item => idOf(item) === String(id)));
    if (volumeIndex < 0) return null;
    const index = sourceAlbum.volumes[volumeIndex].findIndex(item => idOf(item) === String(id));
    album.trackPosition = { volume: volumeIndex + 1, index: index + 1 };
    return {
      id: Number(id), realId: String(id), title: track.title, durationMs: track.durationMs || 0,
      available: true, availableForPremiumUsers: true, availableFullWithoutPermission: true,
      availableForOptions: [], disclaimers: [], storageDir: '', fileSize: 0,
      artists: track.artists || album.artists, albums: [album], coverUri: album.coverUri,
      ogImage: album.ogImage, lyricsAvailable: false,
      lyricsInfo: { hasAvailableTextLyrics: false, hasAvailableSyncLyrics: false },
      type: 'music', rememberPosition: false, trackSharingFlag: 'COVER_ONLY', trackSource: 'OWN',
    };
  }
  function hasTrack(id) { return tracks.has(String(id)) || recoveredTracks.has(String(id)); }
  function albumItem(album) {
    return { type: 'album_item', data: { album: { id: album.id, title: album.title, cover: { uri: album.coverUri }, contentRestrictions: { available: true, disclaimers: [] } }, artists: album.artists.map(artist => ({ ...artist, various: !!artist.various })), releaseDate: album.releaseDate } };
  }
  function addAlbums(artistId, body, path, page) {
    const ids = byArtist.get(artistId) || [];
    if (!ids.length || !body || typeof body !== 'object') return;
    if (path === 'skeletons' && Array.isArray(body.blocks)) {
      const lists = [];
      let artistTab = null;
      function collect(blocks) {
        if (!Array.isArray(blocks)) return;
        lists.push(blocks);
        for (const block of blocks) {
          collect(block?.data?.blocks);
          for (const tab of block?.data?.tabs || []) {
            if (tab?.id === 'artist' && Array.isArray(tab.blocks)) artistTab = tab.blocks;
            collect(tab?.blocks);
          }
        }
      }
      collect(body.blocks);
      if (!lists.some(list => list.some(block => block?.type === 'ARTIST_ALBUMS'))) {
        const list = artistTab || lists.find(items => items.some(block => block?.type === 'ARTIST_POPULAR_TRACKS_AND_RELEASES' || block?.type === 'FAMILIAR_YOU_AND_ARTIST_PICK')) || lists[0];
        list.push({ id: 'artist_albums', type: 'ARTIST_ALBUMS', data: { title: 'Популярные альбомы', showPolicy: 'SHOW_AND_LOAD', viewAllAction: { deeplink: 'yandexmusic://artist/' + artistId + '/all/albums', weblink: '/artist/' + artistId + '/albums' }, source: { uri: '/artists/' + artistId + '/blocks/artist-albums', countWeb: 0, count: 0 } } });
      }
    } else if (path === 'artist-albums' && Array.isArray(body.items)) {
      for (const id of ids) if (!body.items.some(item => idOf(item?.data?.album) === id || ((id !== '989000000400' || item?.data?.album?.contentRestrictions?.available !== false) && (id.startsWith('990') || id.startsWith('989')) && normalizedName(item?.data?.album?.title) === normalizedName(albums.get(id)?.title)))) body.items.push(albumItem(albumDto(id, false, false)));
    } else if ((path === 'direct-albums' || path === 'safe-direct-albums') && page === 0) {
      const list = Array.isArray(body) ? body : body.albums;
      if (!Array.isArray(list)) return;
      const added = ids.filter(id => !list.some(album => idOf(album) === id || ((id !== '989000000400' || album.available !== false) && (id.startsWith('990') || id.startsWith('989')) && normalizedName(album.title) === normalizedName(albums.get(id)?.title))));
      for (const id of added) list.push(albumDto(id, false, false));
      list.sort((a, b) => Date.parse(b.releaseDate || '1970-01-01') - Date.parse(a.releaseDate || '1970-01-01'));
      if (body.pager && typeof body.pager.total === 'number') body.pager.total += added.length;
    }
  }
  function normalizedName(value) {
    return String(value || '').normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('ru-RU');
  }
  async function artistInfo(id) {
    if (!artistCache.has(id)) {
      const promise = (async () => {
        const response = await originalFetch(api + '/artists/' + encodeURIComponent(id), { credentials: 'omit' });
        if (!response.ok) { console.log('[YMLiberty] restore artist HTTP=' + response.status); return null; }
        const result = bodyOf(await originalJson.call(response));
        const artist = result?.artist || null;
        if (!artist || String(artist.id) !== id) return null;
        const albumIds = byArtist.get(id) || [];
        let trackCount = 0;
        for (const albumId of albumIds) for (const volume of albums.get(albumId)?.volumes || []) trackCount += volume.length;
        return { ...artist, id: Number(id), counts: { ...(artist.counts || {}), tracks: Math.max(artist.counts?.tracks || 0, trackCount), directAlbums: Math.max(artist.counts?.directAlbums || 0, albumIds.length) } };
      })().catch(() => null);
      artistCache.set(id, promise);
      promise.then(value => { if (!value) artistCache.delete(id); });
    }
    return artistCache.get(id);
  }
  async function restoreArtistSearch(url, body) {
    const filter = String(url.searchParams.get('filter') || '').toLowerCase();
    const types = url.searchParams.getAll('type').flatMap(value => value.toLowerCase().split(','));
    if (!body || typeof body !== 'object' || Number(url.searchParams.get('page') || 0) !== 0) return;
    if (filter && !['all', 'top', 'artist', 'artists'].includes(filter)) return;
    if (types.length && !types.some(type => ['all', 'artist', 'artists'].includes(type))) return;
    const isTop = !filter || filter === 'all' || filter === 'top';
    const query = normalizedName(url.searchParams.get('text') || body.text);
    if (!query) return;
    const aliases = { face: ['фейс', 'фэйс'], 'noize mc': ['нойз мс', 'нойз мц'] };
    const ids = [];
    for (const [id, name] of artistNames) {
      const canonical = normalizedName(name);
      if (canonical === query || (aliases[canonical] || []).includes(query)) ids.push(id);
    }
    if (!ids.length) return;
    if (url.pathname === '/search/instant/mixed' && Array.isArray(body.results)) {
      for (const id of ids.reverse()) {
        const artist = await artistInfo(id);
        if (!artist) continue;
        const instantArtist = { ...artist, id: String(id) };
        if (!body.results.some(item => item?.type === 'artist' && String(item.artist?.id) === id)) {
          body.results.unshift({ type: 'artist', artist: instantArtist });
        }
        if (isTop && Array.isArray(body.bestResults) && !body.bestResults.some(item => item?.type === 'best_result_artist' && String(item.best_result_artist?.artist?.id) === id)) {
          body.bestResults.unshift({ type: 'best_result_artist', best_result_artist: { artist: instantArtist, trailer: { available: false }, likesCount: instantArtist.likesCount || 0 } });
        }
      }
      return;
    }
    if (!body.artists || typeof body.artists !== 'object') body.artists = { total: 0, perPage: 10, order: 0, results: [] };
    if (!Array.isArray(body.artists.results)) return;
    for (const id of ids.reverse()) {
      if (body.artists.results.some(artist => String(artist?.id) === id)) continue;
      const artist = await artistInfo(id);
      if (!artist) continue;
      body.artists.results.unshift(artist);
      if (typeof body.artists.total === 'number') body.artists.total++;
    }
  }
  function searchWords(value) {
    return normalizedName(value).replace(/ё/gu, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/u).filter(Boolean);
  }
  function trackMatchesSearch(queryWords, title, artists) {
    const plainTitle = String(title || '').replace(/\s*\((?:feat\.?|ft\.?)\s+[^)]*\)/giu, '');
    let baseWords = searchWords(plainTitle);
    const isNoizeLake = normalizedName(plainTitle) === 'кооператив «лебединое озеро»' && (artists || []).some(a => String(a?.id || '') === '160970' || normalizedName(a?.name) === 'noize mc');
    if (isNoizeLake) { baseWords = searchWords('лебединое озеро'); queryWords = queryWords.map(w => w === 'noise' ? 'noize' : w); }
    if (!queryWords.length || !baseWords.length || baseWords.some(word => !queryWords.includes(word))) return false;
    // A one-word title must be searched in full; partial substrings never match.
    const terms = new Set(searchWords([title, ...(artists || []).map(a => a?.name || '')].join(' ')));
    return queryWords.every(word => terms.has(word));
  }
  async function restoreTrackSearch(url, body) {
    if (url.pathname !== '/search/instant/mixed' || !body || !Array.isArray(body.results)) return;
    if (Number(url.searchParams.get('page') || 0) !== 0 || url.searchParams.get('onlyCounters') === 'true') return;
    const filter = String(url.searchParams.get('filter') || '').toLowerCase();
    const types = url.searchParams.getAll('type').flatMap(value => value.toLowerCase().split(','));
    if (filter && !['all', 'top', 'track', 'tracks'].includes(filter)) return;
    if (types.length && !types.some(type => ['all', 'track', 'tracks'].includes(type))) return;
    const words = searchWords(url.searchParams.get('text') || body.text);
    if (!words.length || words.join('').length < 4) return;

    // Local releases are usually validated in the background. For an early search,
    // verify a matching single-track release on demand without waiting for every album.
    for (const album of localCatalog) {
      if (album.tracks.length !== 1 || localAlbums.some(existing => existing.id === album.id)) continue;
      const track = album.tracks[0];
      if (!trackMatchesSearch(words, track.title, [{name: album.artist}]) || !localAllowedUrls.has(track.audioUrl)) continue;
      const duration = await Promise.race([verifiedDuration(track.audioUrl), new Promise(resolve => setTimeout(() => resolve(null), 3000))]);
      if (duration && Math.abs(duration - track.verifiedDurationMs) <= 4000) {
        if (!localAlbums.some(existing => existing.id === album.id)) localAlbums.push({...album, tracks: [{...track, durationMs: duration}]});
        buildState(primaryData);
      }
    }
    const added = [];
    const searchableTracks = new Map([...recoveredTracks, ...tracks]);
    for (const [id, track] of searchableTracks) {
      if (!trackMatchesSearch(words, track.title, track.artists)) continue;
      const dto = trackDto(id);
      if (!dto) continue;
      const alreadyPresent = body.results.some(item => {
        const native = item?.type === 'track' && item.track;
        if (!native) return false;
        if (String(native.id) === id) return true;
        if (id === '989000000401' && native.available !== true) return false;
        const title = searchWords(String(native.title || '').replace(/\s*\((?:feat\.?|ft\.?)\s+[^)]*\)/giu, '')).join(' ');
        const ours = searchWords(String(dto.title || '').replace(/\s*\((?:feat\.?|ft\.?)\s+[^)]*\)/giu, '')).join(' ');
        return title === ours && (native.artists || []).some(a => (dto.artists || []).some(b => String(a.id) === String(b.id)));
      });
      if (!alreadyPresent) added.push({type: 'track', track: dto});
      if (added.length >= 5) break;
    }
    body.results.unshift(...added);
    const special = added.find(item => String(item.track?.id) === '989000000401');
    if (special && words.some(word => word === 'noize' || word === 'noise') && words.includes('mc') && Array.isArray(body.bestResults) && body.bestResults.some(item => item?.type === 'best_result_track' && item.best_result_track?.available !== true && (item.best_result_track?.artists || []).some(a => String(a?.id) === '160970') && normalizedName(item.best_result_track?.title) === normalizedName(special.track.title))) {
      body.bestResults.unshift({type: 'best_result_track', best_result_track: special.track});
    }
  }
  function sameAlbum(source, current) {
    if (!source || !current || normalizedName(source.title) !== normalizedName(current.title)) return false;
    const expected = (source.artists || []).map(artist => String(artist?.id || '')).sort();
    const actual = (current.artists || []).map(artist => String(artist?.id || '')).sort();
    return expected.length > 0 && expected.every(id => /^\d+$/.test(id)) && JSON.stringify(expected) === JSON.stringify(actual);
  }
  function compatibleAlbum(candidate, actual) {
    if (!candidate || !actual || !/^\d+$/.test(String(actual.id || '')) || !actual.title || !Array.isArray(actual.artists) || !actual.artists.length || actual.artists.some(a => !/^\d+$/.test(String(a?.id || '')))) return false;
    if (candidate.album.title && Array.isArray(candidate.album.artists) && candidate.album.artists.length) return sameAlbum(candidate.album, actual);
    return !candidate.album.title && (!candidate.album.artists || candidate.album.artists.length === 0);
  }
  function compatibleTrack(candidate, actual, track) {
    if (candidate.album.title && candidate.album.artists?.length) return true;
    const artists = new Set((track.artists || []).map(a => String(a?.id || '')));
    return artists.size > 0 && actual.artists.every(a => artists.has(String(a.id)));
  }
  async function isAudioReachable(url, timeoutMs = 3000) {
    if ((checkedAudio.get(url) || 0) > Date.now()) return true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await originalFetch(url, { method: 'HEAD', credentials: 'omit', signal: controller.signal });
      if (!response.ok) return false;
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('audio/') && !contentType.startsWith('application/octet-stream')) return false;
      checkedAudio.set(url, Date.now() + 300000);
      return true;
    } catch (_) { return false; }
    finally { clearTimeout(timeout); }
  }
  async function restoreMixedAlbum(id, body, rich) {
    const candidate = mixedCandidates.get(String(id));
    if (!candidate || !body || body.error || String(body.id) !== String(id) || !compatibleAlbum(candidate, body) || !Array.isArray(body.volumes)) return;
    const existing = new Map(body.volumes.flat().filter(item => item && typeof item === 'object').map(item => [idOf(item), item]));
    const pending = [];
    for (const volume of candidate.album.volumes) for (const entry of volume) {
      const trackId = idOf(entry);
      if (existing.has(trackId) || !candidate.replacements.has(trackId) || !compatibleTrack(candidate, body, candidate.replacements.get(trackId))) continue;
      pending.push(trackId);
    }
    if (!pending.length) return;
    const checked = await Promise.all(pending.map(async trackId => {
      const url = window.__YMLibertyGetTrackUrl?.(trackId);
      return [trackId, typeof url === 'string' && await isAudioReachable(url)];
    }));
    const reachable = checked.filter(([, ok]) => ok).map(([trackId]) => trackId);
    if (!reachable.length) return;
    verifiedAlbums.set(String(id), { source: candidate.album, api: { ...body, volumes: undefined } });
    for (const trackId of reachable) recoveredTracks.set(trackId, candidate.replacements.get(trackId));
    const included = new Set();
    const volumes = candidate.album.volumes.map(volume => volume.map(entry => {
      const trackId = idOf(entry);
      const old = existing.get(trackId);
      if (old) { included.add(trackId); return old; }
      if (!reachable.includes(trackId)) return null;
      included.add(trackId);
      return rich ? trackDto(trackId) : { id: Number(trackId) };
    }).filter(Boolean));
    for (const [trackId, item] of existing) if (!included.has(trackId)) volumes[volumes.length - 1].push(item);
    body.volumes = volumes;
    body.trackCount = volumes.reduce((total, volume) => total + volume.length, 0);
    console.log('[YMLiberty] restored album tracks=' + reachable.length);
  }
  // Only restore an existing server DTO when a database maps exactly the same ID.
  // Aliases and metadata-based guesses are intentionally excluded.
  async function restoreExactTracks(entries) {
    if (!Array.isArray(entries) || typeof window.__YMLibertyGetExactTrackUrl !== 'function') return;
    if (entries.some(track => track && track.available === false) && typeof window.__YMLibertyWaitForTrackIndex === 'function') await window.__YMLibertyWaitForTrackIndex();
    const groups = new Map();
    for (const track of entries) {
      if (!track || typeof track !== 'object' || track.available !== false) continue;
      const id = idOf(track.id);
      if (!/^[0-9]{1,14}$/.test(id)) continue;
      const url = window.__YMLibertyGetExactTrackUrl(id);
      if (typeof url !== 'string' || !url.startsWith('https://')) continue;
      if (!groups.has(id)) groups.set(id, { url, tracks: [] });
      groups.get(id).tracks.push(track);
    }
    const jobs = [...groups.values()];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(12, jobs.length) }, async () => {
      while (next < jobs.length) {
        const {url, tracks} = jobs[next++];
        if (!await isAudioReachable(url, 1500)) continue;
        for (const track of tracks) {
          track.available = true;
          track.availableForPremiumUsers = true;
          track.availableFullWithoutPermission = true;
        }
      }
    }));
  }
  function searchTrackDtos(body) {
    if (!body || typeof body !== 'object') return [];
    const out = [];
    for (const item of body.results || []) if (item?.type === 'track' && item.track) out.push(item.track);
    for (const item of body.bestResults || []) if (item?.type === 'best_result_track' && item.best_result_track) out.push(item.best_result_track);
    if (Array.isArray(body.tracks?.results)) out.push(...body.tracks.results);
    return out;
  }
  function playlistOrWaveTracks(parts, body) {
    if (!body || typeof body !== 'object') return null;
    const playlist = (parts[0] === 'playlist' && parts.length === 2) ||
      (parts[0] === 'users' && parts.length === 4 && parts[2] === 'playlists' && /^\d+$/.test(parts[3]));
    if (playlist && Array.isArray(body.tracks)) return body.tracks.map(item => item?.track && typeof item.track === 'object' ? item.track : item);
    const wave = parts[0] === 'rotor' && ((parts[1] === 'session' && (parts.length === 3 && parts[2] === 'new' || parts.length === 4 && ['tracks', 'clone'].includes(parts[3]))) ||
      (parts[1] === 'combined' && parts[2] === 'session' && (parts.length === 4 && parts[3] === 'new' || parts.length === 5 && parts[4] === 'next')));
    if (wave && Array.isArray(body.sequence)) return body.sequence.map(item => item?.track).filter(Boolean);
    return null;
  }
  const previousJson = Response.prototype.json;
  Response.prototype.json = async function () {
    const data = await previousJson.call(this);
    if (typeof this.url !== 'string' || !this.url.startsWith(api + '/')) return data;
    try {
      const url = new URL(this.url);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] === 'albums' && parts[2] === 'with-tracks') {
        await waitForMetadata();
        const body = bodyOf(data);
        const hint = url.searchParams.get('richTracks');
        const rich = hint === 'true' || (hint !== 'false' && (body?.volumes || []).some(volume => volume.some(track => track && typeof track === 'object' && typeof track.title === 'string')));
        await restoreMixedAlbum(parts[1], body, rich);
        await restoreExactTracks((body?.volumes || []).flat());
        return data;
      }
      if (parts[0] === 'search') {
        await waitForMetadata();
        await restoreExactTracks(searchTrackDtos(bodyOf(data)));
        await restoreArtistSearch(url, bodyOf(data));
        await restoreTrackSearch(url, bodyOf(data));
        return data;
      }
      if (parts[0] === 'tracks') {
        const body = bodyOf(data);
        await restoreExactTracks(Array.isArray(body) ? body : [body]);
        return data;
      }
      const nested = playlistOrWaveTracks(parts, bodyOf(data));
      if (nested) { await restoreExactTracks(nested); return data; }
      if (parts[0] !== 'artists' || !/^\d+$/.test(parts[1] || '')) return data;
      const sub = parts[2] === 'blocks' ? parts[3] : parts[2];
      if (!['skeletons', 'direct-albums', 'safe-direct-albums', 'artist-albums'].includes(sub)) return data;
      await waitForMetadata();
      addAlbums(parts[1], bodyOf(data), sub, Number(url.searchParams.get('page') || 0));
    } catch (error) { console.log('[YMLiberty] restore response error ' + String(error)); }
    return data;
  };
  window.fetch = async function (input, init) {
    const urlString = typeof input === 'string' ? input : input?.url;
    if (!urlString || !urlString.startsWith(api + '/')) return originalFetch.call(this, input, init);
    let url;
    try { url = new URL(urlString); } catch (_) { return originalFetch.call(this, input, init); }
    const parts = url.pathname.split('/').filter(Boolean);
    const requestHeaders = new Headers(init?.headers || (input instanceof Request ? input.headers : {}));
    const raw = requestHeaders.has('x-yandex-music-without-invocation-info');
    if (parts[0] === 'albums' && parts[1] && /^\d+$/.test(parts[1]) && (parts.length === 2 || parts[2] === 'with-tracks')) {
      await waitForMetadata();
      if (albums.has(parts[1])) return asResponse(urlString, albumDto(parts[1], parts[2] === 'with-tracks', url.searchParams.get('richTracks') !== 'false'), raw);
    }
    if (parts[0] === 'artists' && parts[2] === 'blocks' && parts[3] === 'artist-albums') {
      await waitForMetadata();
      if (byArtist.has(parts[1])) {
        try {
          const response = await originalFetch.call(this, input, init);
          if (response.ok) return response;
        } catch (_) {}
        const body = { items: [] };
        addAlbums(parts[1], body, 'artist-albums', 0);
        return asResponse(urlString, body, raw);
      }
    }
    if (parts[0] === 'tracks') {
      await waitForMetadata();
      if (parts.length === 2 && hasTrack(idOf(parts[1]))) return asResponse(urlString, [trackDto(idOf(parts[1]))], raw);
      if (parts.length === 1) {
        const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          let body = init?.body;
          if (!body && input instanceof Request) {
            const contentType = input.headers.get('content-type') || '';
            if (contentType.includes('form')) {
              try { body = await input.clone().formData(); } catch (_) {}
            }
          }
          if (body && (typeof body === 'string' || body instanceof URLSearchParams || body instanceof FormData)) {
            const form = typeof body === 'string' ? new URLSearchParams(body) : body;
            const next = form instanceof FormData ? new FormData() : new URLSearchParams();
            const requested = [];
            let hasSynthetic = false;
            let hasOriginal = false;
            for (const [key, value] of form.entries()) {
              if (!['track-ids', 'trackIds'].includes(key) || typeof value !== 'string') {
                next.append(key, value);
                continue;
              }
              const ids = value.split(',');
              requested.push(...ids);
              const ordinary = ids.filter(id => !hasTrack(idOf(id)));
              if (ordinary.length !== ids.length) hasSynthetic = true;
              if (ordinary.length) { hasOriginal = true; next.append(key, ordinary.join(',')); }
            }
            if (hasSynthetic) {
              let fetched = [];
              if (hasOriginal) {
                const outgoing = typeof body === 'string' ? next.toString() : next;
                const options = { ...init, method, body: outgoing };
                if (input instanceof Request) {
                  const headers = new Headers(input.headers);
                  if (next instanceof FormData) headers.delete('content-type');
                  options.headers = headers;
                  options.credentials = input.credentials;
                  options.mode = input.mode;
                  options.signal = input.signal;
                } else if (next instanceof FormData && options.headers) {
                  options.headers = new Headers(options.headers);
                  options.headers.delete('content-type');
                }
                const response = await originalFetch.call(this, urlString, options);
                if (!response.ok) return response;
                fetched = bodyOf(await originalJson.call(response)) || [];
              }
              const ordered = requested.map(id => hasTrack(idOf(id)) ? trackDto(idOf(id)) : fetched.find(track => idOf(track) === idOf(id))).filter(Boolean);
              return asResponse(urlString, ordered, raw);
            }
          }
        }
        const field = url.searchParams.has('track-ids') ? 'track-ids' : url.searchParams.has('trackIds') ? 'trackIds' : null;
        if (field) {
          const requested = url.searchParams.get(field).split(',');
          const synthetic = requested.filter(id => hasTrack(idOf(id)));
          if (synthetic.length) {
            const other = requested.filter(id => !hasTrack(idOf(id)));
            let fetched = [];
            if (other.length) {
              url.searchParams.set(field, other.join(','));
              const response = await originalFetch.call(this, input instanceof Request ? new Request(url.toString(), input) : url.toString(), init);
              if (!response.ok) return response;
              fetched = bodyOf(await originalJson.call(response)) || [];
            }
            const ordered = requested.map(id => hasTrack(idOf(id)) ? trackDto(idOf(id)) : fetched.find(track => idOf(track) === idOf(id))).filter(Boolean);
            return asResponse(urlString, ordered, raw);
          }
        }
      }
    }
    return originalFetch.call(this, input, init);
  };
})();
