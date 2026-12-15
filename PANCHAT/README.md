# PAN CHAT

A real-time temporary chat-room web app built with React, Express, Socket.IO, and WebRTC. Supports private two-person and group rooms via shared code, real-time messaging, file/media sharing, audio-only and video calls, and creator room controls.

## Features

- **Private Rooms:** Two-person rooms or configurable group rooms (up to 30 participants) joined via shared 8-character code or invite link (`?code=XXXXXXXX`).
- **Real-Time Messaging:** Instant Socket.IO messaging with join/leave/system notifications.
- **File & Media Sharing:** Upload and share images (with inline preview & lightbox), videos, audio, documents, and general files up to 25 MB via drag-and-drop, clipboard paste, or file picker.
- **Audio & Video Calls:** Peer-to-peer WebRTC audio-only and video calls with incoming call banner, microphone mute/unmute, camera toggle (including upgrading an audio call to video), and per-participant media state badges.
- **Room Management:** Creator controls to lock/unlock the room, adjust participant limits, remove participants, and close the room.
- **Temporary Data:** Messages are stored only in server memory and uploaded files are tracked per room; closing the room (or the last participant leaving) immediately clears all room messages and deletes room uploads.

## Requirements

- Node.js 18 or newer
- npm

## Run locally

```bash
npm install
cp .env.example .env
npm run dev
```

Open `http://localhost:5173` in two browser windows. Create a room in one window and join using its code or invite link in the other.

For a production-like local run:

```bash
npm run build
NODE_ENV=production npm start
```

Open `http://localhost:3001`.

## Online deployment

### Option A: Single-server deployment (Render / Railway / Fly.io)

1. Push this folder to a GitHub repository.
2. On Render, create **New → Blueprint** (using the included `render.yaml`) or **New → Web Service**.
3. Build command: `npm install && npm run build`
4. Start command: `npm start`
5. Set environment variables:
   - `NODE_ENV` = `production`
   - `CLIENT_ORIGIN` = your deployed URL (e.g. `https://pan-chat.onrender.com`)
   - `MAX_FILE_MB` = `25`
   - Optional WebRTC TURN (recommended for strict corporate/mobile NATs):
     - `TURN_URLS` = `turn:your-turn-server.com:3478`
     - `TURN_USERNAME` = `...`
     - `TURN_CREDENTIAL` = `...`

### Option B: Split frontend (Vercel/Netlify) + backend (Render/Railway)

- Deploy the backend with `npm start` and set `CLIENT_ORIGIN` to your frontend URL.
- Deploy the frontend with `npm run build` (`dist/`) and set `VITE_SERVER_URL` to your backend URL.

> **Note:** Use HTTPS in production. Browsers require a secure context (`https://` or `localhost`) for microphone and camera access.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3001` | Server port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed browser origin(s), comma-separated |
| `MAX_FILE_MB` | `25` | Maximum upload size in MB |
| `VITE_SERVER_URL` | `""` | Backend URL when frontend & backend are hosted separately |
| `TURN_URLS` | `""` | Optional comma-separated TURN server URLs for WebRTC |
| `TURN_USERNAME` | `""` | Optional TURN username |
| `TURN_CREDENTIAL` | `""` | Optional TURN credential |
