import http from 'node:http';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import { loadEnv, requireEnv, upsertEnvVar } from './env.js';

loadEnv();

const slotArg = process.argv[2]?.trim();
const slot = slotArg && /^\d+$/.test(slotArg) && Number(slotArg) >= 2 ? Number(slotArg) : 1;
const suffix = slot === 1 ? '' : `_${slot}`;

const clientIdKey = `SPOTIFY_CLIENT_ID${suffix}`;
const clientSecretKey = `SPOTIFY_CLIENT_SECRET${suffix}`;
const refreshTokenKey = `SPOTIFY_REFRESH_TOKEN${suffix}`;

requireEnv([clientIdKey, clientSecretKey]);

const clientId = process.env[clientIdKey].trim();
const clientSecret = process.env[clientSecretKey].trim();
const redirectUri = (process.env.SPOTIFY_REDIRECT_URI || 'http://127.0.0.1:8888/callback').trim();

const parsedRedirect = new URL(redirectUri);
const host = parsedRedirect.hostname;
const port = Number(parsedRedirect.port || 8888);
const callbackPath = parsedRedirect.pathname;
const state = crypto.randomBytes(16).toString('hex');

const authUrl = new URL('https://accounts.spotify.com/authorize');
authUrl.searchParams.set('response_type', 'code');
authUrl.searchParams.set('client_id', clientId);
authUrl.searchParams.set('scope', 'user-read-currently-playing user-read-playback-state');
authUrl.searchParams.set('redirect_uri', redirectUri);
authUrl.searchParams.set('state', state);

function openBrowser(url) {
  if (process.platform === 'win32') {
    exec(`start "" "${url}"`);
  } else if (process.platform === 'darwin') {
    exec(`open "${url}"`);
  } else {
    exec(`xdg-open "${url}"`);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://${host}:${port}`);
    if (reqUrl.pathname !== callbackPath) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const error = reqUrl.searchParams.get('error');
    const code = reqUrl.searchParams.get('code');
    const returnedState = reqUrl.searchParams.get('state');

    if (error) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h2>Spotify Authorization Failed</h2><p>${error}</p>`);
      console.error(`Spotify ปฏิเสธการเข้าถึง: ${error}`);
      server.close(() => process.exit(1));
      return;
    }

    if (!code || returnedState !== state) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<h2>Invalid state or missing code</h2>');
      return;
    }

    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const tokenRes = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.refresh_token) {
      res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<h2>Token exchange failed</h2><pre>${JSON.stringify(tokenData, null, 2)}</pre>`);
      console.error('ไม่สามารถขอ Refresh Token ได้:', tokenData);
      server.close(() => process.exit(1));
      return;
    }

    upsertEnvVar(refreshTokenKey, tokenData.refresh_token);

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<h2>เชื่อมต่อ Spotify App #${slot} สำเร็จแล้ว!</h2>` +
      `<p>บันทึก <code>${refreshTokenKey}</code> ลงในไฟล์ <code>.env</code> เรียบร้อย ปิดหน้าต่างนี้แล้วรัน <code>npm start</code> ได้เลยครับ</p>`
    );

    console.log(`\n✅ บันทึก ${refreshTokenKey} (App #${slot}) ลงในไฟล์ .env เรียบร้อยแล้ว!`);
    console.log('ตอนนี้คุณสามารถรัน "npm start" เพื่อเริ่มใช้งานได้เลย');
    server.close(() => process.exit(0));
  } catch (err) {
    console.error('เกิดข้อผิดพลาดระหว่างรับ callback:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
    server.close(() => process.exit(1));
  }
});

server.listen(port, host, () => {
  console.log(`กำลังเปิดหน้าเว็บเพื่อล็อกอิน Spotify (${redirectUri})...`);
  console.log('ถ้าเบราว์เซอร์ไม่เปิดอัตโนมัติ ให้คัดลอกลิงก์นี้ไปเปิดเอง:\n');
  console.log(authUrl.toString());
  console.log('');
  openBrowser(authUrl.toString());
});
