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
    for (const source of Array.isArray(data.sources) ? data.sources : []) {
      const durations = new Map();
      const audioUrls = new Map();
      for (const storage of source.tracksStorages || []) {
        if (!/^raw\.githubusercontent\.com\/fcensor-data\/FkCensorData_[0-9]{2}\/refs\/heads\/main\/tracks\/%%$/.test(String(storage.urlTemplate || '').replace(/^https:\/\//, ''))) continue;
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
        if (!/^\d+$/.test(id) || !album || !album.title || !Array.isArray(album.artists) || !album.artists.length || !Array.isArray(album.volumes) || !album.volumes.length) continue;
        // Synthetic albums require complete, playable synthetic tracks. Existing albums stay untouched.
        const entries = album.volumes.flat().map(idOf);
        if (!entries.length) continue;
        if (Number(id) < 2000000000 && album.title && album.artists.length) {
          const replacements = new Map();
          for (const trackId of entries) {
            const record = source.tracks?.[trackId];
            const url = audioUrls.get(trackId);
            if (record?.title && url && Number.isFinite(durations.get(trackId))) {
              replacements.set(trackId, { ...record, durationMs: durations.get(trackId), albumId: id, url });
            }
          }
          if (replacements.size) nextMixed.set(id, { album, replacements });
        }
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
    albums = nextAlbums;
    tracks = nextTracks;
    byArtist = nextArtists;
    artistNames = nextNames;
    mixedCandidates = nextMixed;
    for (const [albumId, verified] of verifiedAlbums) {
      const candidate = mixedCandidates.get(albumId);
      if (!candidate || !sameAlbum(candidate.album, verified.api)) {
        verifiedAlbums.delete(albumId);
        for (const [trackId, track] of recoveredTracks) if (track.albumId === albumId) recoveredTracks.delete(trackId);
        continue;
      }
      verified.source = candidate.album;
      for (const [trackId, track] of recoveredTracks) {
        if (track.albumId !== albumId) continue;
        const current = candidate.replacements.get(trackId);
        if (current) recoveredTracks.set(trackId, current);
        else recoveredTracks.delete(trackId);
      }
    }
    console.log('[YMLiberty] restore albums=' + albums.size + ' tracks=' + tracks.size);
  }
  async function refresh() {
    try {
      const response = await originalFetch(manifestUrl + '?t=' + Date.now(), { credentials: 'omit' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      buildState(await originalJson.call(response));
    } catch (error) {
      console.log('[YMLiberty] restore metadata error ' + String(error));
    } finally { initialized = true; }
  }
  const initialization = refresh();
  setInterval(refresh, 300000);
  async function waitForMetadata() {
    if (!initialized) await Promise.race([initialization, new Promise(resolve => setTimeout(resolve, 4000))]);
  }
  function albumDto(id, withTracks, rich) {
    const verified = verifiedAlbums.get(String(id));
    const album = albums.get(String(id)) || verified?.source;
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
      for (const id of ids) if (!body.items.some(item => idOf(item?.data?.album) === id)) body.items.push(albumItem(albumDto(id, false, false)));
    } else if ((path === 'direct-albums' || path === 'safe-direct-albums') && page === 0) {
      const list = Array.isArray(body) ? body : body.albums;
      if (!Array.isArray(list)) return;
      const added = ids.filter(id => !list.some(album => idOf(album) === id));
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
  function sameAlbum(source, current) {
    if (!source || !current || normalizedName(source.title) !== normalizedName(current.title)) return false;
    const expected = (source.artists || []).map(artist => String(artist?.id || '')).sort();
    const actual = (current.artists || []).map(artist => String(artist?.id || '')).sort();
    return expected.length > 0 && expected.every(id => /^\d+$/.test(id)) && JSON.stringify(expected) === JSON.stringify(actual);
  }
  async function isAudioReachable(url) {
    if ((checkedAudio.get(url) || 0) > Date.now()) return true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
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
    if (!candidate || !body || body.error || String(body.id) !== String(id) || !sameAlbum(candidate.album, body) || !Array.isArray(body.volumes)) return;
    const existing = new Map(body.volumes.flat().filter(item => item && typeof item === 'object').map(item => [idOf(item), item]));
    const pending = [];
    for (const volume of candidate.album.volumes) for (const entry of volume) {
      const trackId = idOf(entry);
      if (existing.has(trackId) || !candidate.replacements.has(trackId)) continue;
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
        return data;
      }
      if (parts[0] === 'search') {
        await waitForMetadata();
        await restoreArtistSearch(url, bodyOf(data));
        return data;
      }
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
