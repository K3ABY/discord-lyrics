const LRCLIB_GET_URL = 'https://lrclib.net/api/get';
const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search';
const USER_AGENT = 'discord-spotify-lyrics-status/1.0.0';

const lyricsCache = new Map();

export function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];

  const lines = [];
  const timeTagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of lrcText.split(/\r?\n/)) {
    const timestamps = [];
    let match;
    timeTagRegex.lastIndex = 0;

    while ((match = timeTagRegex.exec(rawLine)) !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fractionRaw = match[3] || '0';
      const ms = Number(fractionRaw.padEnd(3, '0').slice(0, 3));
      timestamps.push(minutes * 60_000 + seconds * 1000 + ms);
    }

    if (timestamps.length === 0) continue;

    const text = rawLine.replace(timeTagRegex, '').trim();
    for (const timeMs of timestamps) {
      lines.push({ timeMs, text });
    }
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  return lines;
}

function pickBestSyncedResult(results, durationSec, maxDiffSec = null) {
  if (!Array.isArray(results)) return null;
  let withSynced = results.filter((r) => r?.syncedLyrics);
  if (withSynced.length === 0) return null;

  if (durationSec > 0 && maxDiffSec !== null) {
    withSynced = withSynced.filter(
      (r) => typeof r.duration === 'number' && Math.abs(r.duration - durationSec) <= maxDiffSec
    );
    if (withSynced.length === 0) return null;
  }

  withSynced.sort((a, b) => {
    const diffA = Math.abs((a.duration || 0) - durationSec);
    const diffB = Math.abs((b.duration || 0) - durationSec);
    return diffA - diffB;
  });
  return withSynced[0].syncedLyrics;
}

export async function fetchSyncedLyrics({
  trackId,
  title,
  primaryArtist,
  rawTitle,
  album,
  durationMs,
  source = 'spotify',
}) {
  if (lyricsCache.has(trackId)) {
    return lyricsCache.get(trackId);
  }

  const durationSec = Math.round((durationMs || 0) / 1000);
  const isYouTube = source === 'youtube';
  // สำหรับ YouTube บังคับให้ความยาวเพลงใกล้เคียงกับใน LRCLIB ไม่เกิน ±12 วินาที เพื่อกันจับคู่ผิดกับคลิปที่ไม่ใช่เพลง
  const maxDiffSec = isYouTube ? 12 : null;
  let syncedLrc = null;

  // 1) ลองดึงแบบตรงตัวก่อน
  if (title && primaryArtist) {
    try {
      const params = new URLSearchParams({
        track_name: title,
        artist_name: primaryArtist,
      });
      if (album) params.set('album_name', album);
      if (durationSec > 0) params.set('duration', String(durationSec));

      const res = await fetch(`${LRCLIB_GET_URL}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT },
      });

      if (res.ok) {
        const data = await res.json();
        if (data?.syncedLyrics) {
          syncedLrc = data.syncedLyrics;
        }
      }
    } catch (err) {
      console.warn(`[LRCLIB] /api/get ผิดพลาด: ${err.message}`);
    }
  }

  // 2) ถ้าไม่เจอ ลองค้นหาด้วย track_name + artist_name
  if (!syncedLrc && title) {
    try {
      const params = new URLSearchParams({ track_name: title });
      if (primaryArtist) params.set('artist_name', primaryArtist);

      const res = await fetch(`${LRCLIB_SEARCH_URL}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT },
      });

      if (res.ok) {
        const results = await res.json();
        syncedLrc = pickBestSyncedResult(results, durationSec, maxDiffSec);
      }
    } catch (err) {
      console.warn(`[LRCLIB] /api/search ผิดพลาด: ${err.message}`);
    }
  }

  // 3) สำหรับ YouTube ถ้าชื่อศิลปินเป็นชื่อช่องค่ายเพลง ลองค้นด้วยชื่อคลิปที่ทำความสะอาดแล้ว (q=...) พร้อมเช็กความยาวเพลงเข้มงวด
  if (!syncedLrc && isYouTube && (rawTitle || title)) {
    try {
      const params = new URLSearchParams({ q: rawTitle || title });
      const res = await fetch(`${LRCLIB_SEARCH_URL}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT },
      });

      if (res.ok) {
        const results = await res.json();
        syncedLrc = pickBestSyncedResult(results, durationSec, 10);
      }
    } catch (err) {
      console.warn(`[LRCLIB] /api/search?q ผิดพลาด: ${err.message}`);
    }
  }

  const parsed = syncedLrc ? parseLrc(syncedLrc) : null;
  lyricsCache.set(trackId, parsed);
  return parsed;
}

export function getActiveLyricLine(lines, progressMs) {
  if (!Array.isArray(lines) || lines.length === 0) return null;

  let active = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].timeMs <= progressMs) {
      active = lines[i].text;
    } else {
      break;
    }
  }
  return active;
}
