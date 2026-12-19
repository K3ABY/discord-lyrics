import fs from 'node:fs';
import path from 'node:path';

export const ENV_PATH = path.resolve(process.cwd(), '.env');

export function loadEnv(filePath = ENV_PATH) {
  if (!fs.existsSync(filePath)) {
    return;
  }

  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const eqIndex = line.indexOf('=');
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env) || process.env[key] === '') {
      process.env[key] = value;
    }
  }
}

export function upsertEnvVar(key, value, filePath = ENV_PATH) {
  let content = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  const regex = new RegExp(`^${key}=.*$`, 'm');

  if (regex.test(content)) {
    content = content.replace(regex, `${key}=${value}`);
  } else {
    const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
    content += `${prefix}${key}=${value}\n`;
  }

  fs.writeFileSync(filePath, content, 'utf8');
}

export function requireEnv(keys) {
  const missing = keys.filter((k) => !process.env[k] || !process.env[k].trim());
  if (missing.length > 0) {
    throw new Error(
      `ยังไม่ได้ตั้งค่าตัวแปรในไฟล์ .env: ${missing.join(', ')}\n` +
      `กรุณาคัดลอก .env.example เป็น .env แล้วกรอกข้อมูลให้ครบ`
    );
  }
}
