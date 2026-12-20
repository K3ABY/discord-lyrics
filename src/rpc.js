import net from 'node:net';
import crypto from 'node:crypto';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const RECONNECT_DELAY_MS = 10_000;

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
    this.lastActivityKey = null;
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
    this.lastActivityKey = null;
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

  setYouTubeTrack(track, estimatedProgressMs) {
    const startSec = Math.floor((Date.now() - estimatedProgressMs) / 1000);
    const endSec = Math.floor((Date.now() - estimatedProgressMs + track.durationMs) / 1000);

    // อัปเดตเฉพาะเมื่อเปลี่ยนเพลง หรือเวลาเพลงคลาดเคลื่อน/กดกรอเกิน 4 วินาที
    const roundedStartBucket = Math.round(startSec / 4);
    const key = `${track.trackId}|${roundedStartBucket}`;
    if (key === this.lastActivityKey) {
      return false;
    }

    const details = track.title.slice(0, 128);
    const state = (track.artist || 'YouTube Music').slice(0, 128);
    const largeImage =
      track.thumbnailUrl ||
      (track.videoId ? `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg` : undefined);

    const activity = {
      type: 2, // Listening
      details,
      state,
      timestamps: {
        start: startSec,
        end: endSec,
      },
      assets: {
        large_image: largeImage,
        large_text: details,
      },
    };

    if (track.url) {
      activity.buttons = [
        {
          label: track.isYouTubeMusic ? 'Listen on YouTube Music' : 'Listen on YouTube',
          url: track.url,
        },
      ];
    }

    this.lastActivityKey = key;
    return this.sendActivity(activity);
  }

  clear() {
    if (this.lastActivityKey === null && this.pendingActivity === undefined) {
      return;
    }
    this.lastActivityKey = null;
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
