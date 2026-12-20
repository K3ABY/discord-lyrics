const DISCORD_SETTINGS_URL = 'https://discord.com/api/v9/users/@me/settings';
const MAX_STATUS_LENGTH = 128;

function truncate(text, maxLen = MAX_STATUS_LENGTH) {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export class DiscordStatusClient {
  constructor({ token, emoji = '🎵', minUpdateIntervalMs = 15000 }) {
    this.token = token;
    this.emoji = emoji;
    this.minUpdateIntervalMs = Math.max(1000, minUpdateIntervalMs);
    this.lastSentText = null;
    this.lastSentAt = 0;
    this.rateLimitedUntil = 0;
  }

  updateRateLimitFromHeaders(headers) {
    const remaining = headers.get('x-ratelimit-remaining');
    const resetAfter = headers.get('x-ratelimit-reset-after');
    if (remaining !== null && Number(remaining) <= 0 && resetAfter !== null) {
      const waitMs = Math.ceil(Number(resetAfter) * 1000) + 250;
      if (Number.isFinite(waitMs) && waitMs > 0) {
        this.rateLimitedUntil = Math.max(this.rateLimitedUntil, Date.now() + waitMs);
      }
    }
  }

  async setStatus(text, { force = false } = {}) {
    const normalized = text ? truncate(text) : null;

    if (!force && normalized === this.lastSentText) {
      return false;
    }

    const now = Date.now();
    // ห้ามส่งซ้ำระหว่างติด Rate Limit แม้จะ force ก็ตาม (ยกเว้นจะยังไม่ติดลิมิต)
    if (now < this.rateLimitedUntil) {
      return false;
    }
    if (!force && now - this.lastSentAt < this.minUpdateIntervalMs) {
      return false;
    }

    const requestStartedAt = Date.now();
    const payload = {
      custom_status: normalized
        ? {
            text: normalized,
            emoji_name: this.emoji || null,
          }
        : null,
    };

    const res = await fetch(DISCORD_SETTINGS_URL, {
      method: 'PATCH',
      headers: {
        Authorization: this.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    this.updateRateLimitFromHeaders(res.headers);

    if (res.status === 401) {
      throw new Error('DISCORD_TOKEN ไม่ถูกต้องหรือหมดอายุแล้ว กรุณาตรวจสอบในไฟล์ .env');
    }

    if (res.status === 429) {
      let retrySec = Number(res.headers.get('retry-after') || 5);
      try {
        const body = await res.json();
        if (typeof body?.retry_after === 'number') {
          retrySec = body.retry_after;
        }
      } catch {
        // ignore JSON parse error
      }
      this.rateLimitedUntil = Date.now() + Math.ceil(retrySec * 1000) + 500;
      console.warn(`[Discord] ติด Rate Limit รอ ${retrySec.toFixed(1)} วินาที...`);
      return false;
    }

    if (!res.ok) {
      const errText = await res.text();
      console.warn(`[Discord] อัปเดต Status ไม่สำเร็จ (${res.status}): ${errText}`);
      return false;
    }

    this.lastSentText = normalized;
    this.lastSentAt = requestStartedAt;
    return true;
  }

  async clearStatus({ force = false } = {}) {
    if (this.lastSentText === null) return;
    await this.setStatus(null, { force });
  }
}
