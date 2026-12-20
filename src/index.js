import { loadEnv, requireEnv } from './env.js';
import { SpotifyClientPool } from './spotify.js';
import { YouTubeBridge } from './youtube.js';
import { fetchSyncedLyrics, getActiveLyricLine } from './lyrics.js';
import { DiscordStatusClient } from './discord.js';
import { DiscordRpcClient } from './rpc.js';

loadEnv();
requireEnv(['DISCORD_TOKEN']);

const SPOTIFY_POLL_PLAYING_MS = 10_000;
const SPOTIFY_POLL_IDLE_MS = 30_000;
const SPOTIFY_POLL_DEEP_IDLE_MS = 60_000;
const DEEP_IDLE_AFTER_MS = 5 * 60_000;
const TICK_MS = 150;

const config = {
  emoji: process.env.STATUS_EMOJI ?? '🎵',
  minUpdateIntervalMs: Number(process.env.MIN_UPDATE_INTERVAL_MS || 15000),
  statusCooldownMs: Number(process.env.STATUS_COOLDOWN_MINUTES || 10) * 60_000,
  lyricOffsetMs: Number(process.env.LYRIC_OFFSET_MS || 1200),
  clearOnPause: (process.env.CLEAR_ON_PAUSE || 'true').toLowerCase() === 'true',
  fallbackToTrackInfo: (process.env.FALLBACK_TO_TRACK_INFO || 'true').toLowerCase() === 'true',
  youtubeEnabled: (process.env.YOUTUBE_ENABLED || 'true').toLowerCase() === 'true',
  youtubePort: Number(process.env.YOUTUBE_BRIDGE_PORT || 8899),
  youtubeMaxDurationSec: Number(process.env.YOUTUBE_MAX_DURATION_SEC || 900),
};

function loadSpotifyAppsFromEnv() {
  const apps = [];
  for (let i = 1; i <= 10; i++) {
    const suffix = i === 1 ? '' : `_${i}`;
    const clientId = process.env[`SPOTIFY_CLIENT_ID${suffix}`]?.trim();
    const clientSecret = process.env[`SPOTIFY_CLIENT_SECRET${suffix}`]?.trim();
    const refreshToken = process.env[`SPOTIFY_REFRESH_TOKEN${suffix}`]?.trim();
    if (clientId && clientSecret && refreshToken) {
      apps.push({ clientId, clientSecret, refreshToken, label: `App #${i}` });
    }
  }
  return apps;
}

const spotifyApps = loadSpotifyAppsFromEnv();
const hasSpotifyConfig = spotifyApps.length > 0;

if (!hasSpotifyConfig && !config.youtubeEnabled) {
  throw new Error('ต้องเปิดใช้งานอย่างน้อย 1 แหล่งเพลง (Spotify หรือ YouTube) ในไฟล์ .env');
}

const spotify = hasSpotifyConfig ? new SpotifyClientPool(spotifyApps) : null;

const youtube = config.youtubeEnabled
  ? new YouTubeBridge({
      port: config.youtubePort,
      maxDurationSec: config.youtubeMaxDurationSec,
    })
  : null;

const discord = new DiscordStatusClient({
  token: process.env.DISCORD_TOKEN.trim(),
  emoji: config.emoji,
  minUpdateIntervalMs: config.minUpdateIntervalMs,
  cooldownMs: config.statusCooldownMs,
});

const discordClientId = process.env.DISCORD_CLIENT_ID?.trim() || '';
const rpc = discordClientId ? new DiscordRpcClient({ clientId: discordClientId }) : null;

let spotifyTrack = null;
let lastSpotifyActiveAt = Date.now();
let spotifyPollTimer = null;
let activeTrackId = null;
let activeLyrics = null;
let loadingTrackId = null;
let isPollingSpotify = false;
let isTicking = false;
let isShuttingDown = false;

async function ensureLyricsLoaded(track) {
  if (!track || track.trackId === activeTrackId || track.trackId === loadingTrackId) {
    return;
  }

  activeTrackId = track.trackId;
  activeLyrics = null;
  loadingTrackId = track.trackId;

  const sourceLabel = track.source === 'youtube' ? 'YouTube' : 'Spotify';
  console.log(`\n[${sourceLabel}] กำลังเล่น: ${track.title}${track.artist ? ` - ${track.artist}` : ''}`);

  try {
    const lyrics = await fetchSyncedLyrics(track);
    if (activeTrackId === track.trackId) {
      activeLyrics = lyrics;
      if (lyrics && lyrics.length > 0) {
        console.log(`[LRCLIB] พบเนื้อเพลงแบบมีเวลา (${lyrics.length} บรรทัด)`);
      } else {
        console.log(
          track.source === 'youtube'
            ? '[LRCLIB] ไม่พบเนื้อเพลงแบบมีเวลา (ข้ามคลิปนี้ ไม่แสดงบน Status)'
            : '[LRCLIB] ไม่พบเนื้อเพลงแบบมีเวลาสำหรับเพลงนี้'
        );
      }
    }
  } finally {
    if (loadingTrackId === track.trackId) {
      loadingTrackId = null;
    }
  }
}

function getNextSpotifyPollDelay() {
  if (spotifyTrack && spotifyTrack.isPlaying) {
    return SPOTIFY_POLL_PLAYING_MS;
  }
  if (Date.now() - lastSpotifyActiveAt > DEEP_IDLE_AFTER_MS) {
    return SPOTIFY_POLL_DEEP_IDLE_MS;
  }
  return SPOTIFY_POLL_IDLE_MS;
}

function scheduleNextSpotifyPoll() {
  if (!spotify || isShuttingDown) return;
  if (spotifyPollTimer) clearTimeout(spotifyPollTimer);
  spotifyPollTimer = setTimeout(async () => {
    await pollSpotify();
    scheduleNextSpotifyPoll();
  }, getNextSpotifyPollDelay());
}

async function pollSpotify() {
  if (!spotify || isPollingSpotify || isShuttingDown) return;
  isPollingSpotify = true;

  try {
    const state = await spotify.getCurrentlyPlaying();
    if (state?.rateLimited) return;

    spotifyTrack = state ? { ...state, source: 'spotify' } : null;
    if (spotifyTrack?.isPlaying) {
      lastSpotifyActiveAt = Date.now();
    }
  } catch (err) {
    console.error(`[Error] ดึงข้อมูล Spotify ไม่สำเร็จ: ${err.message}`);
  } finally {
    isPollingSpotify = false;
  }
}

function getActiveTrack() {
  // ถ้า Spotify กำลังเล่นอยู่ ให้ใช้ Spotify ก่อน
  if (spotifyTrack && spotifyTrack.isPlaying) {
    return spotifyTrack;
  }
  // ถ้าไม่ได้เปิด Spotify ให้เช็กเพลงจาก YouTube Extension
  if (youtube) {
    const ytTrack = youtube.getCurrentlyPlaying();
    if (ytTrack && ytTrack.isPlaying) {
      return ytTrack;
    }
  }
  return null;
}

async function tickLyrics() {
  if (isTicking || isShuttingDown) return;
  isTicking = true;

  try {
    // ถ้าก่อนหน้านี้เพิ่งติด 429 ให้เคลียร์ Custom Status ทันทีที่พ้น retry_after
    await discord.processPendingClear();

    const track = getActiveTrack();

    if (!track) {
      if (activeTrackId !== null) {
        activeTrackId = null;
        activeLyrics = null;
      }
      if (rpc) {
        rpc.clear();
      }
      if (config.clearOnPause) {
        await discord.clearStatus();
      }
      return;
    }

    if (track.trackId !== activeTrackId && track.trackId !== loadingTrackId) {
      void ensureLyricsLoaded(track);
    }

    const elapsed = Date.now() - track.fetchedAt;
    const rawProgressMs = Math.min(track.durationMs, track.progressMs + elapsed);
    const estimatedProgressMs = Math.min(
      track.durationMs,
      rawProgressMs + config.lyricOffsetMs
    );

    let targetText = null;
    const hasVerifiedLyrics = activeTrackId === track.trackId && activeLyrics && activeLyrics.length > 0;
    if (hasVerifiedLyrics) {
      const line = getActiveLyricLine(activeLyrics, estimatedProgressMs);
      if (line) {
        targetText = line;
      } else if (track.source === 'spotify' && config.fallbackToTrackInfo) {
        targetText = `${track.title} - ${track.artist}`;
      }
    } else if (track.source === 'spotify' && config.fallbackToTrackInfo) {
      targetText = `${track.title} - ${track.artist}`;
    }

    const inStatusCooldown = discord.isInCooldown();

    // อัปเดต Discord Rich Presence (ปกเพลง + ชื่อเพลง + ศิลปิน + แถบเวลา) เฉพาะตอนฟังเพลงบน YouTube
    // และระหว่างที่ Custom Status กำลังพักคูลดาวน์ 10 นาที ให้โชว์เนื้อเพลงที่บรรทัดที่ 3 (large_text) ของ RPC แทน
    if (rpc) {
      if (track.source === 'youtube') {
        if (track.isYouTubeMusic || hasVerifiedLyrics) {
          const rpcLyric = inStatusCooldown && targetText
            ? `${config.emoji ? `${config.emoji} ` : ''}${targetText}`
            : null;
          const rpcUpdated = rpc.setYouTubeTrack(track, rawProgressMs, { lyricText: rpcLyric });
          if (rpcUpdated && rpcLyric) {
            console.log(`[RPC] ${rpcLyric}`);
          }
        } else if (loadingTrackId !== track.trackId) {
          rpc.clear();
        }
      } else {
        // ตอนฟัง Spotify ให้ล้าง YouTube RPC ออก เพื่อไม่ให้ชนกับ Spotify RPC เดิมของ Discord
        rpc.clear();
      }
    }

    if (inStatusCooldown) {
      return;
    }

    if (targetText) {
      const updated = await discord.setStatus(targetText);
      if (updated) {
        console.log(`[Status] ${config.emoji} ${targetText}`);
      }
    } else if (
      track.source === 'youtube' &&
      loadingTrackId !== track.trackId &&
      (!activeLyrics || activeLyrics.length === 0) &&
      config.clearOnPause
    ) {
      // สำหรับ YouTube ถ้าเพลงนี้ไม่มีเนื้อเพลงเลย ให้ล้าง Status ออก (แต่ถ้าแค่เว้นท่อนดนตรีระหว่างเพลง ไม่ต้องยิงลบให้เปลืองโควต้า)
      await discord.clearStatus();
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
  if (spotifyPollTimer) {
    clearTimeout(spotifyPollTimer);
  }
  console.log('\nกำลังปิดโปรแกรม...');
  if (youtube) {
    youtube.close();
  }
  if (rpc) {
    rpc.close();
  }
  if (config.clearOnPause) {
    try {
      await discord.clearStatus({ force: true });
      console.log('ลบ Custom Status เรียบร้อยแล้ว');
    } catch {
      // ignore error during shutdown
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

console.log('🎵 เริ่มทำงาน Discord Lyrics Status แล้ว (กด Ctrl+C เพื่อหยุด)');
if (youtube) {
  youtube.start();
}
if (rpc) {
  rpc.start();
}
if (spotify) {
  console.log(`[Spotify] โหลด App ทั้งหมด ${spotify.size} ตัว${spotify.size > 1 ? ' (สลับอัตโนมัติเมื่อติด Rate Limit)' : ''}`);
  await pollSpotify();
  scheduleNextSpotifyPoll();
}
await tickLyrics();
setInterval(tickLyrics, TICK_MS);
