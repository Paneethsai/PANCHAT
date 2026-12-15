# PAN CHAT

A real-time temporary chat-room web application built with React, Express, Socket.IO, and WebRTC. Supports private two-person and group rooms (up to 30 participants), real-time messaging, file and media sharing, audio-only and video calls, and creator room controls.

## Quick Links

- **Open Live Website:** [https://panchat-9qrj.onrender.com/](https://panchat-9qrj.onrender.com/)
- **Project Documentation (Google Doc):** [PAN CHAT — Project Documentation](https://docs.google.com/document/d/1z-ZzwuMEDiNgFBouCdBQ2VoLku4eERfaTY-GTCt51qg/edit)
- **Latest Source Zip (Google Drive):** [PAN-CHAT-project-v3.zip](https://drive.google.com/file/d/19jfZ7y4roqZOJP3bnP_xymBNMeX6Fk-Z/view?usp=drivesdk)
- **API Health Check:** [https://panchat-9qrj.onrender.com/api/health](https://panchat-9qrj.onrender.com/api/health)
- **XML Sitemap:** [https://panchat-9qrj.onrender.com/sitemap.xml](https://panchat-9qrj.onrender.com/sitemap.xml)
- **Robots.txt:** [https://panchat-9qrj.onrender.com/robots.txt](https://panchat-9qrj.onrender.com/robots.txt)

## Features

- **Private & Group Rooms:** Create two-person rooms or group rooms (up to 30 participants) and join via an 8-character code or shareable invite link (`https://panchat-9qrj.onrender.com/?code=XXXXXXXX`).
- **Real-Time Messaging:** Instant Socket.IO messaging with join/leave/system notifications (retains the latest 200 messages in room memory).
- **Rich File & Media Sharing:** Upload and share images (with inline preview & full-screen lightbox), videos, audio, documents, and general files up to **100 MB** (configurable via `MAX_FILE_MB`) via file picker, drag-and-drop, or clipboard paste.
- **Audio & Video Calls:** Peer-to-peer WebRTC audio-only and video calls with an incoming call banner, microphone mute/unmute, camera toggle (including upgrading an audio call to video), Screen Wake Lock on mobile, and bandwidth-optimized `640×360` video.
- **Creator Controls:** Lock/unlock the room, adjust participant limits (`2`–`30`), remove participants, and close the room.
- **Temporary by Design:** Messages live only in server memory and uploaded files are tracked per room; closing the room (or the last participant leaving) immediately clears all room messages and deletes room uploads.

## Tech Stack

- **Frontend:** React 18, Vite 6, Socket.IO Client, Lucide React
- **Backend:** Node.js, Express 4, Socket.IO 4.8, Multer, express-rate-limit
- **Real-Time Calls:** WebRTC (`RTCPeerConnection` with STUN + optional TURN via `/api/ice-config`)
- **Hosting:** Render (single-server Node Web Service with HTTPS)

## Run Locally

### Requirements
- Node.js 18 or newer
- npm

### Setup
```bash
npm install
cp .env.example .env   # On Windows cmd: copy .env.example .env
npm run dev
