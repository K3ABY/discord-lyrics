import { loadEnv, requireEnv } from './env.js';
import { SpotifyClient } from './spotify.js';
import { fetchSyncedLyrics, getActiveLyricLine } from './lyrics.js';
import { DiscordStatusClient } from './discord.js';

loadEnv();
requireEnv([
  'DISCORD_TOKEN',
  'SPOTIFY_CLIENT_ID',
  'SPOTIFY_CLIENT_SECRET',
  'SPOTIFY_REFRESH_TOKEN',
]);

const SPOTIFY_POLL_MS = 3000;
const TICK_MS = 150;

const config = {
  emoji: process.env.STATUS_EMOJI ?? '🎵',
  minUpdateIntervalMs: Number(process.env.MIN_UPDATE_INTERVAL_MS || 1500),
  lyricOffsetMs: Number(process.env.LYRIC_OFFSET_MS || 1200),
  clearOnPause: (process.env.CLEAR_ON_PAUSE || 'true').toLowerCase() === 'true',
  fallbackToTrackInfo: (process.env.FALLBACK_TO_TRACK_INFO || 'true').toLowerCase() === 'true',
};

const spotify = new SpotifyClient({
  clientId: process.env.SPOTIFY_CLIENT_ID.trim(),
  clientSecret: process.env.SPOTIFY_CLIENT_SECRET.trim(),
  refreshToken: process.env.SPOTIFY_REFRESH_TOKEN.trim(),
});

const discord = new DiscordStatusClient({
  token: process.env.DISCORD_TOKEN.trim(),
  emoji: config.emoji,
  minUpdateIntervalMs: config.minUpdateIntervalMs,
});

let currentTrack = null;
let currentTrackId = null;
let currentLyrics = null;
let isPolling = false;
let isTicking = false;
let isShuttingDown = false;

async function pollSpotify() {
  if (isPolling || isShuttingDown) return;
  isPolling = true;

  try {
    const state = await spotify.getCurrentlyPlaying();
    if (state?.rateLimited) return;

    currentTrack = state;

    if (!state) {
      if (currentTrackId !== null) {
        console.log('[Spotify] ไม่มีเพลงที่กำลังเล่น');
        currentTrackId = null;
        currentLyrics = null;
      }
      return;
    }

    if (state.trackId !== currentTrackId) {
      currentTrackId = state.trackId;
      currentLyrics = null;
      console.log(`\n[Spotify] กำลังเล่น: ${state.title} - ${state.artist}`);

      const lyrics = await fetchSyncedLyrics(state);
      // ตรวจสอบว่าเพลงยังไม่เปลี่ยนระหว่างรอโหลดเนื้อเพลง
      if (currentTrackId === state.trackId) {
        currentLyrics = lyrics;
        if (lyrics && lyrics.length > 0) {
          console.log(`[LRCLIB] พบเนื้อเพลงแบบมีเวลา (${lyrics.length} บรรทัด)`);
        } else {
          console.log('[LRCLIB] ไม่พบเนื้อเพลงแบบมีเวลาสำหรับเพลงนี้');
        }
      }
    }
  } catch (err) {
    console.error(`[Error] ดึงข้อมูล Spotify ไม่สำเร็จ: ${err.message}`);
  } finally {
    isPolling = false;
  }
}

async function tickLyrics() {
  if (isTicking || isShuttingDown) return;
  isTicking = true;

  try {
    if (!currentTrack || !currentTrack.isPlaying) {
      if (config.clearOnPause) {
        await discord.clearStatus();
      }
      return;
    }

    const elapsed = Date.now() - currentTrack.fetchedAt;
    const estimatedProgressMs = Math.min(
      currentTrack.durationMs,
      currentTrack.progressMs + elapsed + config.lyricOffsetMs
    );

    let targetText = null;
    if (currentLyrics && currentLyrics.length > 0) {
      const line = getActiveLyricLine(currentLyrics, estimatedProgressMs);
      if (line) {
        targetText = line;
      } else if (config.fallbackToTrackInfo) {
        targetText = `${currentTrack.title} - ${currentTrack.artist}`;
      }
    } else if (config.fallbackToTrackInfo) {
      targetText = `${currentTrack.title} - ${currentTrack.artist}`;
    }

    if (targetText) {
      const updated = await discord.setStatus(targetText);
      if (updated) {
        console.log(`[Status] ${config.emoji} ${targetText}`);
      }
    }
  } catch (err) {
    console.error(`[Error] ${err.message}`);
    if (err.message.includes('DISCORD_TOKEN')) {
      process.exit(1);
    }
  } finally {
    isTicking = false;
  }
}

async function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log('\nกำลังปิดโปรแกรม...');
  if (config.clearOnPause) {
    try {
      await discord.clearStatus();
      console.log('ลบ Custom Status เรียบร้อยแล้ว');
    } catch {
      // ignore error during shutdown
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('🎵 เริ่มทำงาน Discord Spotify Lyrics Status แล้ว (กด Ctrl+C เพื่อหยุด)');
await pollSpotify();
await tickLyrics();

setInterval(pollSpotify, SPOTIFY_POLL_MS);
setInterval(tickLyrics, TICK_MS);
