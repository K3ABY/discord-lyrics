# Discord Spotify Lyrics Status

โปรแกรม Node.js (ไม่ต้องลงแพ็กเกจเสริม) สำหรับดึงเนื้อเพลงแบบมีเวลา (Synced Lyrics) จาก **LRCLIB** ตามเพลงที่กำลังฟังบน **Spotify** แล้วอัปเดตขึ้น **Discord Custom Status** แบบ Real-time

> **หมายเหตุ:** การใช้ Discord User Token เพื่ออัปเดต Status อัตโนมัติผิดเงื่อนไขการใช้งานของ Discord (ToS) ควรตั้งค่า `MIN_UPDATE_INTERVAL_MS` ไว้อย่างน้อย `3000` มิลลิวินาทีขึ้นไปเพื่อลดโอกาสติด Rate Limit และห้ามแชร์ไฟล์ `.env` ให้ผู้อื่นเด็ดขาด

---

## วิธีตั้งค่าและใช้งาน

### 1. สร้างไฟล์ `.env`
คัดลอกไฟล์ `.env.example` แล้วเปลี่ยนชื่อเป็น `.env`

### 2. สร้าง Spotify Developer App (ฟรี)
1. ไปที่ https://developer.spotify.com/dashboard แล้วล็อกอินด้วยบัญชี Spotify ของคุณ
2. กด **Create app**
   - ตั้งชื่อ App อะไรก็ได้
   - ช่อง **Redirect URIs** ใส่:
     ```
     http://127.0.0.1:8888/callback
     ```
   - ติ๊กเลือก **Web API** แล้วกด Save
3. เข้าไปที่ **Settings** ของ App ที่เพิ่งสร้าง แล้วคัดลอก **Client ID** และ **Client Secret** มาใส่ใน `.env`:
   ```env
   SPOTIFY_CLIENT_ID=your_client_id
   SPOTIFY_CLIENT_SECRET=your_client_secret
   ```

### 3. เชื่อมต่อ Spotify เพื่อรับ Refresh Token
รันคำสั่งนี้ใน Terminal:
```bash
npm run auth
```
เบราว์เซอร์จะเปิดหน้าล็อกอิน Spotify เมื่อกดยอมรับ ระบบจะบันทึก `SPOTIFY_REFRESH_TOKEN` ลงในไฟล์ `.env` ให้โดยอัตโนมัติ

> **เพิ่ม App สำรอง (กัน Spotify Rate Limit):** สามารถเพิ่ม `SPOTIFY_CLIENT_ID_2` / `SPOTIFY_CLIENT_SECRET_2` และ `_3` ใน `.env` แล้วรัน `npm run auth:2` กับ `npm run auth:3` ได้เลย ระบบจะสลับตัวให้อัตโนมัติเมื่อมีตัวใดตัวหนึ่งติด Rate Limit

### 4. ใส่ `DISCORD_TOKEN` ในไฟล์ `.env`
1. เปิด Discord บนเว็บ (https://discord.com/app) แล้วกด `F12` เปิด DevTools
2. ไปที่แท็บ **Network** แล้วพิมพ์กรองว่า `api/v9` (ลองกดเปลี่ยนห้องแชทสัก 1 ครั้ง)
3. คลิกที่ Request ที่ขึ้นมา แล้วดูใน **Request Headers** → คัดลอกค่าของ **`authorization`**
4. นำมาใส่ใน `.env`:
   ```env
   DISCORD_TOKEN=your_discord_token
   ```

### 5. เริ่มใช้งาน
เปิดเพลงบน Spotify (ในคอมหรือมือถือก็ได้) แล้วรัน:
```bash
npm start
```
กด `Ctrl+C` เพื่อหยุดโปรแกรม (ระบบจะลบ Custom Status ออกให้อัตโนมัติหากเปิด `CLEAR_ON_PAUSE=true`)

### 6. คำสั่งรันในพื้นหลังและเปิดอัตโนมัติตอนเปิดคอม (Windows)
- `npm run start:bg` — เริ่มรันในพื้นหลัง (ไม่มีหน้าต่าง Terminal)
- `npm run stop:bg` — หยุดโปรแกรมที่รันอยู่ในพื้นหลัง
- `npm run startup:on` — ตั้งค่าให้รันอัตโนมัติทุกครั้งที่เปิดคอม
- `npm run startup:off` — ยกเลิกการรันอัตโนมัติตอนเปิดคอม

---

## วิธีใช้งานร่วมกับ YouTube / YouTube Music (เฉพาะเพลงเท่านั้น)

ระบบจะกรอง **โฆษณา**, **หนัง/คลิปยาวเกิน 15 นาที**, และ **คลิปที่ไม่ใช่หมวดเพลง** ออกทั้งหมด และจะแสดงบน Discord **เฉพาะเมื่อหาเนื้อเพลงแบบมีเวลาใน LRCLIB เจอเท่านั้น**

### ขั้นตอนติดตั้ง Extension (Chrome / Edge / Brave / Opera)
1. เปิดเบราว์เซอร์แล้วไปที่หน้า Extensions:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
2. เปิดสวิตช์ **Developer mode** (โหมดนักพัฒนาซอฟต์แวร์) มุมขวาบน
3. กด **Load unpacked** (โหลดที่แตกไฟล์แล้ว) แล้วเลือกโฟลเดอร์ `youtube-extension` ในโปรเจกต์นี้
4. รีเฟรชแท็บ YouTube / YouTube Music แล้วเปิดเพลงฟังได้เลย (ถ้าเปิด Spotify อยู่จะใช้ Spotify ก่อน ถ้าไม่ได้เปิด Spotify จะสลับมาใช้ YouTube ให้อัตโนมัติ)

### เปิดแสดงปกเพลง + ชื่อเพลงบน Discord Rich Presence (RPC) ตอนฟัง YouTube
1. ไปที่ https://discord.com/developers/applications แล้วกด **New Application**
2. ตั้งชื่อ App ที่อยากให้ขึ้นบนโปรไฟล์ เช่น `YouTube Music` (จะขึ้นว่า *Listening to YouTube Music*)
3. คัดลอก **Application ID** มาใส่ในไฟล์ `.env`:
   ```env
   DISCORD_CLIENT_ID=your_application_id
   ```
4. รีสตาร์ทโปรแกรม (และกดปุ่ม Reload ที่ตัว Extension 1 ครั้ง) — เวลาฟังเพลงบน YouTube จะขึ้นทั้ง **ปกเพลง + ชื่อเพลง + ศิลปิน + แถบเวลา** บน RPC และ **เนื้อเพลงแบบ Real-time** บน Custom Status พร้อมกัน!
