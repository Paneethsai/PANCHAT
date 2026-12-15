import express from "express";
import http from "http";
import cors from "cors";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { Server } from "socket.io";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const server = http.createServer(app);
const PORT = Number(process.env.PORT) || 3001;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || "http://localhost:5173";
const UPLOAD_DIR = path.join(__dirname, "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.set("trust proxy", 1);

const allowedOrigins = [
  ...CLIENT_ORIGIN.split(","),
  process.env.RENDER_EXTERNAL_URL || "",
]
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const isLocalNetworkOrigin = (origin) =>
  /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?$/i.test(origin);

const isOriginAllowed = (origin, req) => {
  if (!origin) return true;
  const cleanOrigin = origin.replace(/\/+$/, "");
  if (allowedOrigins.includes("*")) return true;
  if (allowedOrigins.includes(cleanOrigin)) return true;
  if (req) {
    const host = req.get("host");
    if (host && (cleanOrigin === `https://${host}` || cleanOrigin === `http://${host}`)) {
      return true;
    }
  }
  if (process.env.NODE_ENV !== "production" && isLocalNetworkOrigin(cleanOrigin)) {
    return true;
  }
  if (process.env.NODE_ENV === "production" && !process.env.CLIENT_ORIGIN) {
    return true;
  }
  return false;
};

const corsOrigin = (origin, callback) => {
  if (isOriginAllowed(origin)) return callback(null, true);
  return callback(new Error("Origin not allowed by CORS"));
};

if (process.env.NODE_ENV === "production") {
  const dist = path.resolve(__dirname, "../dist");
  app.use(express.static(dist));
}

app.use((req, res, next) =>
  cors((r, cb) => {
    const allowed = isOriginAllowed(r.header("Origin"), r);
    cb(allowed ? null : new Error("Origin not allowed by CORS"), { origin: allowed, credentials: true });
  })(req, res, next)
);
app.use(express.json({ limit: "32kb" }));
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    maxAge: "1h",
    immutable: false,
    setHeaders: (res) => {
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  })
);
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false }));

const BLOCKED_EXTENSIONS = new Set([
  ".exe", ".bat", ".cmd", ".sh", ".msi", ".dll", ".scr", ".vbs", ".ps1", ".com", ".pif", ".cpl", ".hta",
]);

const maxFileMb = Number(process.env.MAX_FILE_MB) || 100;
const maxFileBytes = maxFileMb * 1024 * 1024;
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, "").slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: maxFileBytes, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (BLOCKED_EXTENSIONS.has(ext)) {
      return cb(new Error("Executable file types are not allowed for safety."), false);
    }
    cb(null, true);
  },
});

// MVP storage: rooms and chat history live in server memory. Server restart clears all rooms.
const rooms = new Map();
const socketRoom = new Map();
const socketName = new Map();
const ownerTokens = new Map();

const makeCode = () => crypto.randomBytes(4).toString("hex").toUpperCase();
const cleanName = (value) =>
  String(value || "Guest")
    .trim()
    .replace(/[<>]/g, "")
    .slice(0, 24) || "Guest";

function deleteRoomFiles(room) {
  if (!room?.uploadedFiles?.size) return;
  for (const filename of room.uploadedFiles) {
    const safeName = path.basename(filename);
    const filePath = path.join(UPLOAD_DIR, safeName);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore cleanup errors on already-removed files
    }
  }
  room.uploadedFiles.clear();
}

function destroyRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  room.messages = [];
  deleteRoomFiles(room);
  rooms.delete(code);
  ownerTokens.delete(code);
}

const publicRoom = (room) => ({
  code: room.code,
  capacity: room.capacity,
  maxParticipants: room.maxParticipants,
  locked: room.locked,
  creatorId: room.creatorId,
  members: [...room.members.values()].map((m) => ({ id: m.id, name: m.name })),
  createdAt: room.createdAt,
  activeCall: room.activeCall
    ? {
        active: true,
        mode: room.activeCall.mode,
        startedByName: room.activeCall.startedByName,
        participants: [...room.activeCall.participants],
      }
    : { active: false, participants: [] },
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, app: "PAN CHAT", activeRooms: rooms.size, maxFileMb });
});

app.get("/api/ice-config", (_req, res) => {
  const iceServers = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ];
  const turnUrls = process.env.TURN_URLS || process.env.TURN_URL;
  if (turnUrls) {
    iceServers.push({
      urls: turnUrls.split(",").map((u) => u.trim()).filter(Boolean),
      username: process.env.TURN_USERNAME || "",
      credential: process.env.TURN_CREDENTIAL || "",
    });
  }
  res.json({ iceServers });
});

app.post("/api/upload", upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Choose a file first." });
  const roomCode = String(req.body?.roomCode || req.headers["x-room-code"] || "")
    .trim()
    .toUpperCase();
  const room = rooms.get(roomCode);
  if (room) {
    room.uploadedFiles.add(req.file.filename);
  }
  res.json({
    url: `/uploads/${req.file.filename}`,
    filename: req.file.filename,
    name: path.basename(req.file.originalname).slice(0, 160),
    size: req.file.size,
    mime: req.file.mimetype || "application/octet-stream",
  });
});

app.use((err, _req, res, _next) => {
  if (err?.code === "LIMIT_FILE_SIZE") {
    return res.status(400).json({ error: `File exceeds ${maxFileMb} MB limit.` });
  }
  res.status(400).json({ error: err.message || "Upload failed." });
});

const io = new Server(server, {
  cors: { origin: corsOrigin, methods: ["GET", "POST"], credentials: true },
  transports: ["polling", "websocket"],
  pingTimeout: 25000,
  pingInterval: 10000,
  maxHttpBufferSize: 1e6,
});

function leaveCallForSocket(room, code, socketId) {
  if (!room?.activeCall) return;
  if (!room.activeCall.participants.has(socketId)) return;
  room.activeCall.participants.delete(socketId);
  io.to(code).emit("call-peer-left", { peerId: socketId });
  if (room.activeCall.participants.size === 0) {
    room.activeCall = null;
  }
  io.to(code).emit("call-state", publicRoom(room).activeCall);
}

function leaveRoom(socket, reason = "left") {
  const code = socketRoom.get(socket.id);
  if (!code) return;
  const room = rooms.get(code);
  const memberName = room?.members.get(socket.id)?.name || socketName.get(socket.id) || "A participant";

  socketRoom.delete(socket.id);
  socketName.delete(socket.id);
  socket.leave(code);

  if (!room) return;
  leaveCallForSocket(room, code, socket.id);
  room.members.delete(socket.id);

  if (room.members.size === 0) {
    destroyRoom(code);
    return;
  }

  io.to(code).emit("presence", publicRoom(room));
  io.to(code).emit("system", { text: `${memberName} ${reason}.`, at: Date.now() });
}

io.on("connection", (socket) => {
  socket.on("create-room", ({ name, capacity, maxParticipants }, ack = () => {}) => {
    let code;
    do {
      code = makeCode();
    } while (rooms.has(code));

    const token = crypto.randomBytes(24).toString("hex");
    const isGroup = capacity === "group";
    const parsedLimit = Number(maxParticipants);
    const limit = isGroup
      ? Number.isFinite(parsedLimit)
        ? Math.min(30, Math.max(3, Math.round(parsedLimit)))
        : 30
      : 2;

    const displayName = cleanName(name);
    const room = {
      code,
      capacity: isGroup ? "group" : "two",
      maxParticipants: limit,
      locked: false,
      creatorId: socket.id,
      members: new Map(),
      createdAt: Date.now(),
      messages: [],
      uploadedFiles: new Set(),
      activeCall: null,
    };

    room.members.set(socket.id, { id: socket.id, name: displayName });
    rooms.set(code, room);
    ownerTokens.set(code, token);
    socket.join(code);
    socketRoom.set(socket.id, code);
    socketName.set(socket.id, displayName);

    ack({ ok: true, room: publicRoom(room), ownerToken: token });
  });

  socket.on("join-room", ({ code, name }, ack = () => {}) => {
    const normalized = String(code || "").trim().toUpperCase();
    const room = rooms.get(normalized);
    if (!room) {
      return ack({ ok: false, error: "Room not found. Check the code or create a new room." });
    }
    if (room.locked) {
      return ack({ ok: false, error: "This room is locked by its creator." });
    }
    if (room.members.size >= room.maxParticipants) {
      return ack({
        ok: false,
        error:
          room.maxParticipants === 2
            ? "This two-person room is full."
            : `This room has reached its ${room.maxParticipants}-person limit.`,
      });
    }

    const displayName = cleanName(name);
    room.members.set(socket.id, { id: socket.id, name: displayName });
    socket.join(normalized);
    socketRoom.set(socket.id, normalized);
    socketName.set(socket.id, displayName);

    ack({ ok: true, room: publicRoom(room), messages: room.messages });
    socket.to(normalized).emit("system", { text: `${displayName} joined the room.`, at: Date.now() });
    io.to(normalized).emit("presence", publicRoom(room));
  });

  socket.on("chat-message", ({ text }) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    const value = String(text || "").trim().slice(0, 4000);
    if (!room || !value) return;

    const message = {
      id: crypto.randomUUID(),
      type: "text",
      text: value,
      name: socketName.get(socket.id) || "Guest",
      senderId: socket.id,
      at: Date.now(),
    };
    room.messages.push(message);
    room.messages = room.messages.slice(-200);
    io.to(code).emit("message", message);
  });

  socket.on("file-message", (payload) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || !payload?.url || !String(payload.url).startsWith("/uploads/")) return;

    const message = {
      id: crypto.randomUUID(),
      type: "file",
      url: String(payload.url),
      name: String(payload.name || "Shared file").slice(0, 160),
      size: Number(payload.size) || 0,
      mime: String(payload.mime || "application/octet-stream").slice(0, 120),
      senderName: socketName.get(socket.id) || "Guest",
      senderId: socket.id,
      at: Date.now(),
    };
    room.messages.push(message);
    room.messages = room.messages.slice(-200);
    io.to(code).emit("message", message);
  });

  // Call signaling & state
  socket.on("call-join", ({ mode }) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    const callMode = mode === "audio" ? "audio" : "video";
    const callerName = socketName.get(socket.id) || "Guest";

    if (!room.activeCall) {
      room.activeCall = {
        mode: callMode,
        startedBy: socket.id,
        startedByName: callerName,
        participants: new Set([socket.id]),
      };
      io.to(code).emit("system", {
        text: `${callerName} started ${callMode === "audio" ? "an audio" : "a video"} call.`,
        at: Date.now(),
      });
    } else {
      room.activeCall.participants.add(socket.id);
      if (callMode === "video" && room.activeCall.mode === "audio") {
        room.activeCall.mode = "video";
      }
      for (const peerId of room.activeCall.participants) {
        if (peerId !== socket.id) {
          io.to(peerId).emit("call-peer-joined", { peerId: socket.id, mode: callMode });
        }
      }
    }
    io.to(code).emit("call-state", publicRoom(room).activeCall);
  });

  socket.on("call-leave", () => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room) return;
    leaveCallForSocket(room, code, socket.id);
  });

  socket.on("call-media-state", ({ muted, cameraOff }) => {
    const code = socketRoom.get(socket.id);
    if (!code) return;
    socket.to(code).emit("call-media-state", {
      peerId: socket.id,
      muted: Boolean(muted),
      cameraOff: Boolean(cameraOff),
    });
  });

  // WebRTC signaling only. Media flows peer-to-peer; PAN CHAT does not record calls.
  socket.on("webrtc-offer", ({ to, offer }) => {
    if (socketRoom.get(socket.id) && socketRoom.get(socket.id) === socketRoom.get(to)) {
      io.to(to).emit("webrtc-offer", { from: socket.id, offer });
    }
  });
  socket.on("webrtc-answer", ({ to, answer }) => {
    if (socketRoom.get(socket.id) && socketRoom.get(socket.id) === socketRoom.get(to)) {
      io.to(to).emit("webrtc-answer", { from: socket.id, answer });
    }
  });
  socket.on("webrtc-ice", ({ to, candidate }) => {
    if (socketRoom.get(socket.id) && socketRoom.get(socket.id) === socketRoom.get(to)) {
      io.to(to).emit("webrtc-ice", { from: socket.id, candidate });
    }
  });

  // Creator controls
  socket.on("toggle-lock", ({ token }, ack = () => {}) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || ownerTokens.get(code) !== token) {
      return ack({ ok: false, error: "Only the room creator can lock or unlock this room." });
    }
    room.locked = !room.locked;
    io.to(code).emit("presence", publicRoom(room));
    io.to(code).emit("system", {
      text: room.locked ? "Room locked by the creator. New joins are paused." : "Room unlocked by the creator.",
      at: Date.now(),
    });
    ack({ ok: true, locked: room.locked });
  });

  socket.on("update-limit", ({ token, maxParticipants }, ack = () => {}) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || ownerTokens.get(code) !== token) {
      return ack({ ok: false, error: "Only the room creator can change the participant limit." });
    }
    const minAllowed = Math.max(2, room.members.size);
    const parsed = Math.min(30, Math.max(minAllowed, Math.round(Number(maxParticipants) || minAllowed)));
    room.maxParticipants = parsed;
    room.capacity = parsed === 2 ? "two" : "group";
    io.to(code).emit("presence", publicRoom(room));
    io.to(code).emit("system", {
      text: `Participant limit updated to ${parsed}.`,
      at: Date.now(),
    });
    ack({ ok: true, maxParticipants: parsed });
  });

  socket.on("kick-member", ({ token, targetId }, ack = () => {}) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!room || ownerTokens.get(code) !== token) {
      return ack({ ok: false, error: "Only the room creator can remove participants." });
    }
    if (!targetId || targetId === socket.id || !room.members.has(targetId)) {
      return ack({ ok: false, error: "Participant not found." });
    }
    const targetName = room.members.get(targetId)?.name || "Participant";
    const targetSocket = io.sockets.sockets.get(targetId);

    leaveCallForSocket(room, code, targetId);
    room.members.delete(targetId);
    socketRoom.delete(targetId);
    socketName.delete(targetId);

    if (targetSocket) {
      targetSocket.emit("kicked", { text: "You were removed from the room by the creator." });
      targetSocket.leave(code);
    }

    io.to(code).emit("presence", publicRoom(room));
    io.to(code).emit("system", { text: `${targetName} was removed by the creator.`, at: Date.now() });
    ack({ ok: true });
  });

  socket.on("close-room", ({ token }, ack = () => {}) => {
    const code = socketRoom.get(socket.id);
    const room = rooms.get(code);
    if (!code || !room || ownerTokens.get(code) !== token) {
      return ack({ ok: false, error: "Only the room creator can close this room." });
    }
    io.to(code).emit("room-closed", { text: "The room creator closed this room. All messages and files were cleared." });
    for (const memberId of room.members.keys()) {
      const memberSocket = io.sockets.sockets.get(memberId);
      if (memberSocket) {
        memberSocket.leave(code);
        socketRoom.delete(memberId);
        socketName.delete(memberId);
      }
    }
    destroyRoom(code);
    ack({ ok: true });
  });

  socket.on("leave-room", () => leaveRoom(socket, "left the room"));
  socket.on("disconnect", () => leaveRoom(socket, "disconnected"));
});

// Fallback cleanup: remove any orphaned uploaded files older than 24 hours.
setInterval(() => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const name of fs.readdirSync(UPLOAD_DIR)) {
      if (name === ".gitkeep") continue;
      const file = path.join(UPLOAD_DIR, name);
      try {
        if (fs.statSync(file).mtimeMs < cutoff) fs.unlinkSync(file);
      } catch {
        // Ignore individual file errors
      }
    }
  } catch {
    // Ignore directory read errors
  }
}, 60 * 60 * 1000).unref();

if (process.env.NODE_ENV === "production") {
  const dist = path.resolve(__dirname, "../dist");
  app.get("*", (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

server.listen(PORT, () => console.log(`PAN CHAT server listening on ${PORT}`));
