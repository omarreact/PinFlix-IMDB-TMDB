const API = 'https://api.themoviedb.org/3';

export class TmdbError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'TmdbError';
    this.status = status;
  }
}

export class TmdbClient {
  constructor(token, fetchImpl = fetch, { apiKey = '', catalogueUrl = '', proxyBaseUrl = '' } = {}) {
    this.token = token;
    this.apiKey = apiKey;
    this.fetchImpl = fetchImpl;
    this.catalogueUrl = catalogueUrl;
    this.proxyBaseUrl = proxyBaseUrl.replace(/\/+$/, '');
    if (this.proxyBaseUrl) {
      let proxy;
      try { proxy = new URL(this.proxyBaseUrl); } catch { throw new TmdbError('TMDB proxy URL is invalid.'); }
      if (proxy.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(proxy.hostname)) {
        throw new TmdbError('TMDB proxy URL must use HTTPS.');
      }
      if (proxy.username || proxy.password || proxy.search || proxy.hash) {
        throw new TmdbError('TMDB proxy URL must not contain credentials, query parameters, or a fragment.');
      }
    }
    this.cataloguePromise = null;
    this.usingSnapshot = false;
    this.snapshotGeneratedAt = '';
  }

  async request(path, params = {}, signal) {
    if (!this.token && !this.apiKey && !this.proxyBaseUrl) throw new TmdbError('TMDB credentials or a metadata proxy are required.');
    const url = new URL(`${this.proxyBaseUrl || API}${path}`);
    if (!this.token && this.apiKey && !this.proxyBaseUrl) url.searchParams.set('api_key', this.apiKey);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
    });
    let response;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timeout = setTimeout(() => controller.abort(), 8500);
    try {
      const headers = { Accept: 'application/json' };
      if (this.token && !this.proxyBaseUrl) headers.Authorization = `Bearer ${this.token}`;
      response = await this.fetchImpl(url, { headers, signal: controller.signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (controller.signal.aborted)
        throw new TmdbError('TMDB request timed out.');
      throw new TmdbError('Network error while contacting TMDB.');
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    }
    if (!response.ok) {
      let detail = '';
      try { detail = (await response.json())?.status_message || ''; } catch {}
      throw new TmdbError(detail || `TMDB request failed (${response.status}).`, response.status);
    }
    return response.json();
  }

  async loadSnapshot() {
    if (!this.catalogueUrl) throw new TmdbError('No local catalogue is configured.');
    if (!this.cataloguePromise) {
      this.cataloguePromise = Promise.resolve()
        .then(() => this.fetchImpl(this.catalogueUrl, { headers: { Accept: 'application/json' } }))
        .then(async response => {
          if (!response.ok) throw new Error('Cached catalogue unavailable');
          const snapshot = await response.json();
          if (snapshot.version !== 1 || !Array.isArray(snapshot.items) ||
              typeof snapshot.details !== 'object' || !snapshot.details)
            throw new Error('Invalid cached catalogue');
          return snapshot;
        })
        .catch(error => { this.cataloguePromise = null; throw error; });
    }
    return this.cataloguePromise;
  }

  async withSnapshot(operation, fallback) {
    // After the first network failure, use the same-origin snapshot immediately
    // for available titles rather than making every click wait for another timeout.
    if (this.usingSnapshot && this.cataloguePromise) {
      try { return fallback(await this.loadSnapshot()); } catch { /* Online-only item: retry live TMDB. */ }
    }
    try {
      const result = await operation();
      this.usingSnapshot = false;
      return result;
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      if (!this.catalogueUrl) throw error;
      try {
        const snapshot = await this.loadSnapshot();
        this.usingSnapshot = true;
        this.snapshotGeneratedAt = snapshot.generated_at || '';
        return fallback(snapshot);
      } catch (snapshotError) {
        // Cached selection exists but does not include the requested item.
        if (snapshotError instanceof TmdbError) throw snapshotError;
        // Preserve the original request failure when the snapshot itself is missing.
        throw error;
      }
    }
  }

  trending(signal) {
    return this.withSnapshot(
      async () => {
        const data = await this.request('/trending/all/week', {}, signal);
        return (data.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
      },
      snapshot => snapshot.items
    );
  }

  searchMulti(query, signal) {
    return this.withSnapshot(
      async () => {
        const data = await this.request('/search/multi', { query, include_adult: 'false' }, signal);
        return (data.results || []).filter(item => item.media_type === 'movie' || item.media_type === 'tv');
      },
      snapshot => {
        const term = String(query).trim().toLocaleLowerCase();
        return snapshot.items.filter(item =>
          [item.title || item.name || '', item.overview || '']
            .some(value => value.toLocaleLowerCase().includes(term))
        );
      }
    );
  }

  details(mediaType, id, signal) {
    return this.withSnapshot(
      () => this.request(`/${mediaType}/${id}`, { append_to_response: 'external_ids,videos' }, signal),
      snapshot => {
        const detail = snapshot.details[`${mediaType}:${id}`];
        if (!detail) throw new TmdbError('This title is not in the offline catalogue.');
        return detail;
      }
    );
  }

  season(tvId, seasonNumber, signal) {
    return this.withSnapshot(
      () => this.request(`/tv/${tvId}/season/${seasonNumber}`, {}, signal),
      snapshot => {
        const detail = snapshot.details[`tv:${tvId}`];
        const season = (detail?.seasons || []).find(row => row.season_number === Number(seasonNumber));
        if (!season) throw new TmdbError('Season details unavailable in the cached catalogue.');
        // Playback only needs season/episode numbers; offline labels are intentionally generic.
        return {
          season_number: Number(seasonNumber),
          episodes: Array.from({ length: Math.min(Number(season.episode_count) || 0, 300) }, (_, i) => ({
            episode_number: i + 1,
            name: `Episode ${i + 1} (cached)`,
            overview: 'Episode synopsis unavailable while TMDB is unreachable.'
          }))
        };
      }
    );
  }

  image(path, size = 'w500') {
    return path ? `https://image.tmdb.org/t/p/${size}${path}` : '';
  }
}
