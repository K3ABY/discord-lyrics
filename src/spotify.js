const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const CURRENTLY_PLAYING_URL = 'https://api.spotify.com/v1/me/player/currently-playing?additional_types=track';

export class SpotifyClient {
  constructor({ clientId, clientSecret, refreshToken, label = 'App #1' }) {
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.refreshToken = refreshToken;
    this.label = label;
    this.accessToken = null;
    this.tokenExpiresAt = 0;
    this.rateLimitedUntil = 0;
  }

  isRateLimited() {
    return Date.now() < this.rateLimitedUntil;
  }

  async refreshAccessToken() {
    const basicAuth = Buffer.from(`${this.clientId}:${this.clientSecret}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.refreshToken,
    });

    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`[${this.label}] Spotify token refresh failed (${res.status}): ${errText}`);
    }

    const data = await res.json();
    this.accessToken = data.access_token;
    this.tokenExpiresAt = Date.now() + Math.max(60, (data.expires_in ?? 3600) - 60) * 1000;
    if (data.refresh_token) {
      this.refreshToken = data.refresh_token;
    }
    return this.accessToken;
  }

  async getAccessToken(forceRefresh = false) {
    if (!forceRefresh && this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }
    return this.refreshAccessToken();
  }

  async getCurrentlyPlaying() {
    if (this.isRateLimited()) {
      return { rateLimited: true };
    }

    let token = await this.getAccessToken();
    let requestStartedAt = Date.now();
    let res = await fetch(CURRENTLY_PLAYING_URL, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 401) {
      token = await this.getAccessToken(true);
      requestStartedAt = Date.now();
      res = await fetch(CURRENTLY_PLAYING_URL, {
        headers: { Authorization: `Bearer ${token}` },
      });
    }

    if (res.status === 204) {
      return null;
    }

    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') || 5);
      this.rateLimitedUntil = Date.now() + retryAfter * 1000;
      console.warn(`[Spotify ${this.label}] ติด Rate Limit รอ ${retryAfter} วินาที...`);
      return { rateLimited: true };
    }

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`[${this.label}] Spotify API error (${res.status}): ${errText}`);
    }

    const data = await res.json();
    if (!data || !data.item || data.currently_playing_type !== 'track') {
      return null;
    }

    const track = data.item;
    // ใช้จุดกึ่งกลางระหว่างส่งคำขอกับรับคำตอบ เพื่อชดเชย latency ของ Spotify API
    const syncedAt = Math.round((requestStartedAt + Date.now()) / 2);
    return {
      isPlaying: Boolean(data.is_playing),
      trackId: track.id,
      title: track.name,
      artist: (track.artists || []).map((a) => a.name).join(', '),
      primaryArtist: track.artists?.[0]?.name || '',
      album: track.album?.name || '',
      durationMs: track.duration_ms || 0,
      progressMs: data.progress_ms || 0,
      fetchedAt: syncedAt,
    };
  }
}

export class SpotifyClientPool {
  constructor(configs) {
    this.clients = configs.map(
      (cfg, idx) => new SpotifyClient({ ...cfg, label: cfg.label || `App #${idx + 1}` })
    );
    this.activeIndex = 0;
  }

  get size() {
    return this.clients.length;
  }

  async getCurrentlyPlaying() {
    const total = this.clients.length;
    if (total === 0) return null;

    for (let attempt = 0; attempt < total; attempt++) {
      const idx = (this.activeIndex + attempt) % total;
      const client = this.clients[idx];

      if (client.isRateLimited()) {
        continue;
      }

      if (idx !== this.activeIndex) {
        console.log(`[Spotify] สลับไปใช้ ${client.label} อัตโนมัติ`);
        this.activeIndex = idx;
      }

      const result = await client.getCurrentlyPlaying();
      if (result?.rateLimited) {
        continue;
      }

      return result;
    }

    return { rateLimited: true };
  }
}
