const DISCORD_SETTINGS_URL = 'https://discord.com/api/v9/users/@me/settings';
const MAX_STATUS_LENGTH = 128;

function truncate(text, maxLen = MAX_STATUS_LENGTH) {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export class DiscordStatusClient {
  constructor({ token, emoji = '🎵', minUpdateIntervalMs = 15000, cooldownMs = 10 * 60_000 }) {
    this.token = token;
    this.emoji = emoji;
    this.minUpdateIntervalMs = Math.max(1000, minUpdateIntervalMs);
    this.cooldownMs = Math.max(60_000, cooldownMs);
    this.lastSentText = null;
    this.lastSentAt = 0;
    this.rateLimitedUntil = 0;
    this.cooldownUntil = 0;
    this.pendingCooldownClear = false;
    this.wasInCooldown = false;
  }

  isInCooldown() {
    const active = Date.now() < this.cooldownUntil;
    if (!active && this.wasInCooldown) {
      this.wasInCooldown = false;
      console.log('[Discord] ครบเวลาพักแล้ว กลับมาแสดงเนื้อเพลงบน Custom Status ตามปกติ');
    }
    return active;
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

  async processPendingClear() {
    if (!this.pendingCooldownClear) return;
    if (Date.now() < this.rateLimitedUntil) return;

    this.pendingCooldownClear = false;
    if (this.lastSentText === null) return;

    const ok = await this.sendStatusPayload(null);
    if (ok) {
      console.log('[Discord] ลบ Custom Status ออกแล้ว (กำลังพักโควต้า แสดงเนื้อเพลงบน RPC แทนชั่วคราว)');
    }
  }

  async sendStatusPayload(normalized) {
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
      const waitMs = Math.ceil(retrySec * 1000) + 1000;
      this.rateLimitedUntil = Date.now() + waitMs;

      // เข้าโหมดพัก Custom Status ตาม cooldownMs (ค่าเริ่มต้น 10 นาที) และตั้งเวลาลบ Status ออกหลังพ้น retry_after
      if (!this.isInCooldown()) {
        const cooldownMin = Math.round(this.cooldownMs / 60_000);
        this.cooldownUntil = Date.now() + this.cooldownMs;
        this.wasInCooldown = true;
        if (this.lastSentText !== null) {
          this.pendingCooldownClear = true;
        }
        console.warn(
          `[Discord] ติด Rate Limit (${retrySec.toFixed(1)} วิ) -> พัก Custom Status ${cooldownMin} นาที และย้ายเนื้อเพลงไปขึ้นบน RPC ชั่วคราว`
        );
      } else if (normalized === null) {
        // ถ้าจังหวะลบ Status ยังโดน 429 ให้ลองลบอีกครั้งหลังพ้น retry_after
        this.pendingCooldownClear = true;
      }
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

  async setStatus(text, { force = false } = {}) {
    const normalized = text ? truncate(text) : null;

    if (!force && normalized === this.lastSentText) {
      return false;
    }

    const now = Date.now();
    if (!force && this.isInCooldown()) {
      return false;
    }
    if (now < this.rateLimitedUntil) {
      return false;
    }
    if (!force && now - this.lastSentAt < this.minUpdateIntervalMs) {
      return false;
    }

    return this.sendStatusPayload(normalized);
  }

  async clearStatus({ force = false } = {}) {
    if (this.lastSentText === null) return;
    await this.setStatus(null, { force });
  }
}
