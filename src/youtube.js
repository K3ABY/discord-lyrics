import http from 'node:http';

const STALE_TIMEOUT_MS = 6000;

const NOISE_PATTERNS = [
  /\((?:official\s*)?(?:music\s*)?(?:video|mv|audio|lyric(?:s)?(?:\s*video)?|visualizer|live|hd|4k|hq|explicit|clean|remastered|version)[^)]*\)/gi,
  /\[(?:official\s*)?(?:music\s*)?(?:video|mv|audio|lyric(?:s)?(?:\s*video)?|visualizer|live|hd|4k|hq|explicit|clean|remastered)[^\]]*\]/gi,
  /\|\s*(?:official\s*)?(?:mv|music\s*video|lyric\s*video|audio).*$/gi,
  /\b(?:official\s+music\s+video|official\s+video|official\s+mv|official\s+lyric\s+video|official\s+audio|lyric\s+video)\b/gi,
];

export function cleanYouTubeTitle(rawTitle = '') {
  let cleaned = rawTitle;
  for (const pattern of NOISE_PATTERNS) {
    cleaned = cleaned.replace(pattern, '');
  }
  return cleaned.replace(/\s{2,}/g, ' ').replace(/^[\s\-–—|]+|[\s\-–—|]+$/g, '').trim();
}

export function cleanYouTubeChannel(rawChannel = '') {
  return rawChannel
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .replace(/\s*Official$/i, '')
    .trim();
}

export function parseYouTubeTrack(rawTitle = '', rawChannel = '', isYouTubeMusic = false) {
  const cleanedChannel = cleanYouTubeChannel(rawChannel);
  const cleanedTitle = cleanYouTubeTitle(rawTitle);

  if (isYouTubeMusic && cleanedChannel) {
    return {
      title: cleanedTitle || rawTitle.trim(),
      artist: cleanedChannel,
      primaryArtist: cleanedChannel.split(/[,&•]/)[0].trim(),
    };
  }

  // ลองแยก "Artist - Song Title" จากชื่อคลิป YouTube
  const separatorMatch = cleanedTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (separatorMatch) {
    const left = separatorMatch[1].trim();
    const right = separatorMatch[2].trim();
    if (left && right) {
      return {
        title: right,
        artist: left,
        primaryArtist: left.split(/[,&]|feat\.?|ft\.?/i)[0].trim(),
      };
    }
  }

  return {
    title: cleanedTitle || rawTitle.trim(),
    artist: cleanedChannel,
    primaryArtist: cleanedChannel.split(/[,&]|feat\.?|ft\.?/i)[0].trim(),
  };
}

export class YouTubeBridge {
  constructor({ port = 8899, maxDurationSec = 900 } = {}) {
    this.port = port;
    this.maxDurationMs = maxDurationSec * 1000;
    this.server = null;
    this.latestTrack = null;
    this.lastUpdatedAt = 0;
  }

  start() {
    if (this.server) return;

    this.server = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (req.method === 'POST' && req.url === '/youtube') {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
          if (body.length > 32_768) {
            req.destroy();
          }
        });

        req.on('end', () => {
          try {
            const payload = JSON.parse(body || '{}');
            this.handlePayload(payload);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
          } catch {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
          }
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    this.server.on('error', (err) => {
      console.warn(`[YouTube] เปิดพอร์ต ${this.port} ไม่สำเร็จ: ${err.message}`);
    });

    this.server.listen(this.port, '127.0.0.1', () => {
      console.log(`[YouTube] รอรับข้อมูลเพลงจาก Extension ที่ http://127.0.0.1:${this.port}/youtube`);
    });
  }

  handlePayload(payload) {
    this.lastUpdatedAt = Date.now();

    // กรองโฆษณา, คลิปที่หยุดอยู่, คลิปที่ไม่ใช่เพลง และคลิปที่ยาวเกินกำหนด (เช่น หนัง/พอดแคสต์)
    const durationMs = Number(payload.durationMs || 0);
    if (
      !payload.isPlaying ||
      payload.isAd ||
      !payload.isMusic ||
      !payload.videoId ||
      !payload.title ||
      durationMs <= 0 ||
      durationMs > this.maxDurationMs
    ) {
      this.latestTrack = null;
      return;
    }

    const parsed = parseYouTubeTrack(
      String(payload.title),
      String(payload.channel || ''),
      Boolean(payload.isYouTubeMusic)
    );

    this.latestTrack = {
      source: 'youtube',
      isPlaying: true,
      isYouTubeMusic: Boolean(payload.isYouTubeMusic),
      videoId: String(payload.videoId),
      trackId: `yt:${payload.videoId}`,
      title: parsed.title,
      artist: parsed.artist,
      primaryArtist: parsed.primaryArtist,
      rawTitle: cleanYouTubeTitle(String(payload.title)),
      thumbnailUrl: typeof payload.thumbnailUrl === 'string' ? payload.thumbnailUrl : '',
      url: typeof payload.url === 'string' ? payload.url : '',
      album: '',
      durationMs,
      progressMs: Math.max(0, Number(payload.progressMs || 0)),
      fetchedAt: Date.now(),
    };
  }

  getCurrentlyPlaying() {
    if (!this.latestTrack) return null;
    if (Date.now() - this.lastUpdatedAt > STALE_TIMEOUT_MS) {
      this.latestTrack = null;
      return null;
    }
    return this.latestTrack;
  }

  close() {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}
