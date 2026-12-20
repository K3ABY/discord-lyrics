import net from 'node:net';
import crypto from 'node:crypto';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const RECONNECT_DELAY_MS = 10_000;
const RPC_LYRIC_MIN_INTERVAL_MS = 3500;

function encodePacket(opcode, payload) {
  const json = JSON.stringify(payload);
  const data = Buffer.from(json, 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode, 0);
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data]);
}

function getIpcPath(index) {
  if (process.platform === 'win32') {
    return `\\\\?\\pipe\\discord-ipc-${index}`;
  }
  const base =
    process.env.XDG_RUNTIME_DIR ||
    process.env.TMPDIR ||
    process.env.TMP ||
    process.env.TEMP ||
    '/tmp';
  return `${base}/discord-ipc-${index}`;
}

export class DiscordRpcClient {
  constructor({ clientId }) {
    this.clientId = clientId;
    this.socket = null;
    this.ready = false;
    this.connecting = false;
    this.closed = false;
    this.reconnectTimer = null;
    this.recvBuffer = Buffer.alloc(0);
    this.lastTrackKey = null;
    this.lastLyricText = null;
    this.lastSentAt = 0;
    this.pendingActivity = undefined;
  }

  start() {
    if (this.closed || this.connecting || this.ready) return;
    this.connectNextPipe(0);
  }

  connectNextPipe(pipeIndex) {
    if (this.closed) return;
    if (pipeIndex > 9) {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }

    this.connecting = true;
    const socket = net.createConnection(getIpcPath(pipeIndex));

    const onErrorBeforeConnect = () => {
      socket.destroy();
      this.connectNextPipe(pipeIndex + 1);
    };

    socket.once('error', onErrorBeforeConnect);

    socket.once('connect', () => {
      socket.removeListener('error', onErrorBeforeConnect);
      this.socket = socket;
      this.recvBuffer = Buffer.alloc(0);

      socket.on('data', (chunk) => this.handleData(chunk));
      socket.on('error', () => this.handleDisconnect());
      socket.on('close', () => this.handleDisconnect());

      socket.write(
        encodePacket(OP_HANDSHAKE, {
          v: 1,
          client_id: this.clientId,
        })
      );
    });
  }

  handleData(chunk) {
    this.recvBuffer = Buffer.concat([this.recvBuffer, chunk]);

    while (this.recvBuffer.length >= 8) {
      const opcode = this.recvBuffer.readUInt32LE(0);
      const length = this.recvBuffer.readUInt32LE(4);
      if (this.recvBuffer.length < 8 + length) {
        return;
      }

      const body = this.recvBuffer.subarray(8, 8 + length).toString('utf8');
      this.recvBuffer = this.recvBuffer.subarray(8 + length);

      let msg = null;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }

      if (opcode === OP_PING && this.socket && !this.socket.destroyed) {
        this.socket.write(encodePacket(OP_PONG, msg));
      } else if (opcode === OP_CLOSE) {
        this.handleDisconnect();
      } else if (opcode === OP_FRAME && msg?.cmd === 'DISPATCH' && msg?.evt === 'READY') {
        this.ready = true;
        this.connecting = false;
        console.log('[RPC] เชื่อมต่อ Discord Rich Presence สำเร็จ');
        if (this.pendingActivity !== undefined) {
          const act = this.pendingActivity;
          this.pendingActivity = undefined;
          this.sendActivity(act);
        }
      }
    }
  }

  handleDisconnect() {
    const wasReady = this.ready;
    this.ready = false;
    this.connecting = false;
    this.lastTrackKey = null;
    this.lastLyricText = null;
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    if (wasReady && !this.closed) {
      console.warn('[RPC] การเชื่อมต่อ Discord RPC หลุด กำลังเชื่อมต่อใหม่...');
    }
    if (!this.closed) {
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start();
    }, RECONNECT_DELAY_MS);
  }

  sendActivity(activity) {
    if (!this.ready || !this.socket || this.socket.destroyed) {
      this.pendingActivity = activity;
      return false;
    }

    const packet = encodePacket(OP_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity,
      },
      nonce: crypto.randomUUID(),
    });

    this.socket.write(packet);
    return true;
  }

  setYouTubeTrack(track, estimatedProgressMs, { lyricText = null } = {}) {
    const startSec = Math.floor((Date.now() - estimatedProgressMs) / 1000);
    const endSec = Math.floor((Date.now() - estimatedProgressMs + track.durationMs) / 1000);

    const normalizedLyric = lyricText
      ? lyricText.replace(/\s+/g, ' ').trim().slice(0, 128)
      : null;

    // อัปเดตทันทีเมื่อเปลี่ยนเพลง หรือเวลาเพลงคลาดเคลื่อน/กดกรอเกิน 4 วินาที
    const roundedStartBucket = Math.round(startSec / 4);
    const trackKey = `${track.trackId}|${roundedStartBucket}`;
    const trackChanged = trackKey !== this.lastTrackKey;
    const lyricChanged = normalizedLyric !== this.lastLyricText;

    if (!trackChanged && !lyricChanged) {
      return false;
    }

    // ถ้าเปลี่ยนแค่เนื้อเพลง (ไม่ได้เปลี่ยนเพลงและไม่ได้เพิ่งออกจากโหมดคูลดาวน์) ให้หน่วงอย่างน้อย 3.5 วิเพื่อไม่ให้เกินลิมิต RPC IPC
    const leavingLyricMode = this.lastLyricText !== null && normalizedLyric === null;
    if (!trackChanged && !leavingLyricMode && Date.now() - this.lastSentAt < RPC_LYRIC_MIN_INTERVAL_MS) {
      return false;
    }

    const details = track.title.slice(0, 128);
    const state = (track.artist || 'YouTube Music').slice(0, 128);
    const largeImage =
      track.thumbnailUrl ||
      (track.videoId ? `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg` : undefined);

    const assets = {
      large_image: largeImage,
    };
    if (normalizedLyric) {
      assets.large_text = normalizedLyric;
    }

    const activity = {
      type: 2, // Listening
      details,
      state,
      timestamps: {
        start: startSec,
        end: endSec,
      },
      assets,
    };

    if (track.url) {
      activity.buttons = [
        {
          label: track.isYouTubeMusic ? 'Listen on YouTube Music' : 'Listen on YouTube',
          url: track.url,
        },
      ];
    }

    this.lastTrackKey = trackKey;
    this.lastLyricText = normalizedLyric;
    this.lastSentAt = Date.now();
    return this.sendActivity(activity);
  }

  clear() {
    if (this.lastTrackKey === null && this.pendingActivity === undefined) {
      return;
    }
    this.lastTrackKey = null;
    this.lastLyricText = null;
    this.sendActivity(null);
  }

  close() {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ready && this.socket && !this.socket.destroyed) {
      this.sendActivity(null);
    }
    if (this.socket) {
      this.socket.end();
      this.socket.destroy();
      this.socket = null;
    }
    this.ready = false;
  }
}
