import React, { useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import {
  Check,
  Copy,
  Crown,
  Download,
  File,
  FileText,
  Film,
  Image as ImageIcon,
  Link as LinkIcon,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  Mic,
  MicOff,
  Music,
  Paperclip,
  Phone,
  PhoneOff,
  Plus,
  Send,
  ShieldCheck,
  Unlock,
  UserX,
  Users,
  Video,
  VideoOff,
  X,
} from "lucide-react";

const API = import.meta.env.VITE_SERVER_URL || "";
const socket = io(API || window.location.origin, {
  autoConnect: false,
  transports: ["polling", "websocket"],
});

const DEFAULT_RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
  ],
};

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getFileIcon(mime = "") {
  if (mime.startsWith("image/")) return <ImageIcon size={18} />;
  if (mime.startsWith("video/")) return <Film size={18} />;
  if (mime.startsWith("audio/")) return <Music size={18} />;
  if (mime.includes("pdf") || mime.includes("word") || mime.includes("text") || mime.includes("sheet")) {
    return <FileText size={18} />;
  }
  return <File size={18} />;
}

export default function App() {
  const [screen, setScreen] = useState("home");
  const [name, setName] = useState("");
  const [code, setCode] = useState(() => {
    const param = new URLSearchParams(window.location.search).get("code");
    return param ? param.trim().toUpperCase().slice(0, 8) : "";
  });
  const [capacity, setCapacity] = useState("two");
  const [groupLimit, setGroupLimit] = useState(30);

  const [room, setRoom] = useState(null);
  const [ownerToken, setOwnerToken] = useState("");
  const [messages, setMessages] = useState([]);
  const [members, setMembers] = useState([]);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState({ text: "", tone: "info" });
  const [busyAction, setBusyAction] = useState("");
  const [maxFileMb, setMaxFileMb] = useState(100);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [copiedType, setCopiedType] = useState("");
  const [lightbox, setLightbox] = useState(null);

  // Call & WebRTC state
  const [callState, setCallState] = useState({ active: false, mode: "video", startedByName: "", participants: [] });
  const [callDismissed, setCallDismissed] = useState(false);
  const [callOn, setCallOn] = useState(false);
  const [callMode, setCallMode] = useState("video");
  const [callStatus, setCallStatus] = useState("");
  const [remoteStreams, setRemoteStreams] = useState({});
  const [peerMediaState, setPeerMediaState] = useState({});
  const [localStream, setLocalStream] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);

  const listRef = useRef(null);
  const peers = useRef({});
  const pendingCandidates = useRef({});
  const localVideo = useRef(null);
  const localStreamRef = useRef(null);
  const callOnRef = useRef(false);
  const rtcConfigRef = useRef(DEFAULT_RTC_CONFIG);
  const wakeLockRef = useRef(null);

  const showNotice = (text, tone = "warn") => setNotice({ text, tone });
  const clearNotice = () => setNotice({ text: "", tone: "info" });

  useEffect(() => {
    fetch(`${API}/api/ice-config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.iceServers?.length) rtcConfigRef.current = { iceServers: data.iceServers };
      })
      .catch(() => {});
    fetch(`${API}/api/health`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.maxFileMb) setMaxFileMb(Number(data.maxFileMb));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (screen !== "room") return;
    const id = setInterval(() => {
      fetch(`${API}/api/health`).catch(() => {});
    }, 8 * 60 * 1000);
    return () => clearInterval(id);
  }, [screen]);

  useEffect(() => {
    const onMessage = (m) => setMessages((prev) => [...prev, m]);
    const onPresence = (r) => {
      setMembers(r.members);
      setRoom(r);
      if (r.activeCall) setCallState(r.activeCall);
    };
    const onSystem = (m) =>
      setMessages((prev) => [...prev, { ...m, type: "system", id: crypto.randomUUID() }]);

    const resetToHome = (text, tone = "warn") => {
      stopCall(false);
      socket.disconnect();
      setRoom(null);
      setMembers([]);
      setMessages([]);
      setOwnerToken("");
      setDrawerOpen(false);
      setConfirmClose(false);
      setCallState({ active: false, mode: "video", startedByName: "", participants: [] });
      setScreen("home");
      showNotice(text, tone);
    };

    const onClosed = (m) => resetToHome(m.text, "warn");
    const onKicked = (m) => resetToHome(m.text, "warn");

    const onCallState = (state) => {
      setCallState(state || { active: false, mode: "video", startedByName: "", participants: [] });
      if (!state?.active) setCallDismissed(false);
    };

    const onCallPeerJoined = async ({ peerId }) => {
      if (!callOnRef.current || !localStreamRef.current) return;
      try {
        const pc = makePeer(peerId);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("webrtc-offer", { to: peerId, offer: pc.localDescription });
      } catch (err) {
        console.warn("Offer error:", err);
      }
    };

    const onCallPeerLeft = ({ peerId }) => {
      closePeer(peerId);
    };

    const onCallMediaState = ({ peerId, muted: peerMuted, cameraOff: peerCamOff }) => {
      setPeerMediaState((prev) => ({
        ...prev,
        [peerId]: { muted: peerMuted, cameraOff: peerCamOff },
      }));
    };

    const onOffer = async ({ from, offer }) => {
      if (!callOnRef.current || !localStreamRef.current) return;
      try {
        const pc = makePeer(from);
        await pc.setRemoteDescription(offer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("webrtc-answer", { to: from, answer: pc.localDescription });
        await flushCandidates(from);
      } catch (err) {
        console.warn("Answer error:", err);
      }
    };

    const onAnswer = async ({ from, answer }) => {
      const pc = peers.current[from];
      if (pc) {
        await pc.setRemoteDescription(answer).catch(console.warn);
        await flushCandidates(from);
      }
    };

    const onIce = async ({ from, candidate }) => {
      const pc = peers.current[from];
      if (pc?.remoteDescription) {
        await pc.addIceCandidate(candidate).catch(console.warn);
      } else {
        (pendingCandidates.current[from] ||= []).push(candidate);
      }
    };

    socket.on("message", onMessage);
    socket.on("presence", onPresence);
    socket.on("system", onSystem);
    socket.on("room-closed", onClosed);
    socket.on("kicked", onKicked);
    socket.on("call-state", onCallState);
    socket.on("call-peer-joined", onCallPeerJoined);
    socket.on("call-peer-left", onCallPeerLeft);
    socket.on("call-media-state", onCallMediaState);
    socket.on("webrtc-offer", onOffer);
    socket.on("webrtc-answer", onAnswer);
    socket.on("webrtc-ice", onIce);
    const onConnectError = (err) => {
      setBusyAction("");
      showNotice(`Connection failed: ${err?.message || "Cannot reach server."}`, "warn");
    };
    socket.on("connect_error", onConnectError);

    return () => {
      socket.off("connect_error", onConnectError);
      socket.off("message", onMessage);
      socket.off("presence", onPresence);
      socket.off("system", onSystem);
      socket.off("room-closed", onClosed);
      socket.off("kicked", onKicked);
      socket.off("call-state", onCallState);
      socket.off("call-peer-joined", onCallPeerJoined);
      socket.off("call-peer-left", onCallPeerLeft);
      socket.off("call-media-state", onCallMediaState);
      socket.off("webrtc-offer", onOffer);
      socket.off("webrtc-answer", onAnswer);
      socket.off("webrtc-ice", onIce);
    };
  }, []);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    if (localVideo.current && localStream) {
      localVideo.current.srcObject = localStream;
    }
  }, [localStream, callOn, cameraOff]);

  function closePeer(id) {
    const pc = peers.current[id];
    if (pc) {
      pc.close();
      delete peers.current[id];
    }
    delete pendingCandidates.current[id];
    setRemoteStreams((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  function makePeer(id) {
    if (peers.current[id]) return peers.current[id];
    const pc = new RTCPeerConnection(rtcConfigRef.current);
    localStreamRef.current?.getTracks().forEach((track) => {
      pc.addTrack(track, localStreamRef.current);
    });
    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit("webrtc-ice", { to: id, candidate: e.candidate });
    };
    pc.ontrack = (e) => {
      setRemoteStreams((prev) => ({ ...prev, [id]: e.streams[0] }));
    };
    pc.onconnectionstatechange = () => {
      if (["failed", "closed", "disconnected"].includes(pc.connectionState)) {
        closePeer(id);
      }
    };
    peers.current[id] = pc;
    return pc;
  }

  async function flushCandidates(id) {
    const pc = peers.current[id];
    if (!pc) return;
    for (const c of pendingCandidates.current[id] || []) {
      await pc.addIceCandidate(c).catch(console.warn);
    }
    delete pendingCandidates.current[id];
  }

  async function startCall(requestedMode = "video") {
    clearNotice();
    let actualMode = requestedMode;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: requestedMode === "video" ? { facingMode: "user", width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 20, max: 24 } } : false,
      });
    } catch {
      if (requestedMode === "video") {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          actualMode = "audio";
          showNotice("Camera unavailable — joined with audio only.", "info");
        } catch {
          return showNotice("Microphone/camera permission was denied or no media device was found.", "warn");
        }
      } else {
        return showNotice("Microphone permission was denied or no microphone was found.", "warn");
      }
    }

    localStreamRef.current = stream;
    callOnRef.current = true;
    setLocalStream(stream);
    setCallMode(actualMode);
    setMuted(false);
    setCameraOff(actualMode === "audio");
    setCallOn(true);
    setCallDismissed(false);
    setCallStatus(actualMode === "audio" ? "Audio call connected" : "Video call connected");

    if ("wakeLock" in navigator) {
      navigator.wakeLock.request("screen").then((wl) => { wakeLockRef.current = wl; }).catch(() => {});
    }
    socket.emit("call-join", { mode: actualMode });
    socket.emit("call-media-state", { muted: false, cameraOff: actualMode === "audio" });
  }

  function stopCall(notifyServer = true) {
    if (notifyServer && callOnRef.current) {
      socket.emit("call-leave");
    }
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
    callOnRef.current = false;
    Object.values(peers.current).forEach((pc) => pc.close());
    peers.current = {};
    pendingCandidates.current = {};
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    setLocalStream(null);
    setRemoteStreams({});
    setPeerMediaState({});
    setCallOn(false);
    setMuted(false);
    setCameraOff(false);
    setCallStatus("");
  }

  function toggleMute() {
    if (!localStreamRef.current) return;
    const nextMuted = !muted;
    localStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMuted(nextMuted);
    socket.emit("call-media-state", { muted: nextMuted, cameraOff });
  }

  async function toggleCamera() {
    if (!localStreamRef.current) return;
    const videoTracks = localStreamRef.current.getVideoTracks();
    if (videoTracks.length > 0) {
      const nextCamOff = !cameraOff;
      videoTracks.forEach((t) => {
        t.enabled = !nextCamOff;
      });
      setCameraOff(nextCamOff);
      socket.emit("call-media-state", { muted, cameraOff: nextCamOff });
      return;
    }

    // Upgrade from audio-only call to video call
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      const newTrack = camStream.getVideoTracks()[0];
      localStreamRef.current.addTrack(newTrack);
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));
      setCallMode("video");
      setCameraOff(false);

      for (const [peerId, pc] of Object.entries(peers.current)) {
        pc.addTrack(newTrack, localStreamRef.current);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit("webrtc-offer", { to: peerId, offer: pc.localDescription });
      }
      socket.emit("call-media-state", { muted, cameraOff: false });
    } catch {
      showNotice("Could not access camera to enable video.", "warn");
    }
  }

  function createRoom(e) {
    e?.preventDefault();
    clearNotice();
    if (!name.trim()) return showNotice("Enter a display name first.", "warn");
    if (busyAction) return;
    setBusyAction("create");
    socket.connect();
    socket.timeout(10000).emit(
      "create-room",
      { name, capacity, maxParticipants: capacity === "two" ? 2 : groupLimit },
      (err, result) => {
        setBusyAction("");
        if (err) return showNotice("Server did not respond. Make sure the backend is running.", "warn");
        if (!result?.ok) return showNotice(result?.error || "Could not create room.", "warn");
        setRoom(result.room);
        setMembers(result.room.members);
        setOwnerToken(result.ownerToken);
        setMessages([]);
        setCallState(result.room.activeCall || { active: false, participants: [] });
        setScreen("room");
      }
    );
  }

  function joinRoom(e) {
    e?.preventDefault();
    clearNotice();
    if (!name.trim() || !code.trim()) return showNotice("Enter your display name and room code.", "warn");
    if (busyAction) return;
    setBusyAction("join");
    socket.connect();
    socket.timeout(10000).emit("join-room", { name, code }, (err, result) => {
      setBusyAction("");
      if (err) return showNotice("Server did not respond. Make sure the backend is running.", "warn");
      if (!result?.ok) return showNotice(result?.error || "Could not join room.", "warn");
      setRoom(result.room);
      setMembers(result.room.members);
      setMessages(result.messages || []);
      setOwnerToken("");
      setCallState(result.room.activeCall || { active: false, participants: [] });
      setScreen("room");
    });
  }

  function sendMessage(e) {
    e.preventDefault();
    if (!draft.trim()) return;
    socket.emit("chat-message", { text: draft });
    setDraft("");
  }

  async function sendFile(file) {
    if (!file) return;
    if (file.size > maxFileMb * 1024 * 1024) {
      return showNotice(`Files must be ${maxFileMb} MB or smaller.`, "warn");
    }
    setUploading(true);
    clearNotice();
    const form = new FormData();
    form.append("roomCode", room?.code || "");
    form.append("file", file);
    try {
      const response = await fetch(`${API}/api/upload`, { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Upload failed");
      socket.emit("file-message", data);
    } catch (err) {
      showNotice(err.message || "File upload failed.", "warn");
    } finally {
      setUploading(false);
    }
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) sendFile(file);
  }

  function handlePaste(e) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          sendFile(file);
          break;
        }
      }
    }
  }

  function toggleRoomLock() {
    if (!ownerToken) return;
    socket.emit("toggle-lock", { token: ownerToken }, (res) => {
      if (!res?.ok) showNotice(res?.error || "Could not update room lock.", "warn");
    });
  }

  function updateParticipantLimit(nextLimit) {
    if (!ownerToken) return;
    socket.emit("update-limit", { token: ownerToken, maxParticipants: nextLimit }, (res) => {
      if (!res?.ok) showNotice(res?.error || "Could not update participant limit.", "warn");
    });
  }

  function kickMember(targetId) {
    if (!ownerToken) return;
    socket.emit("kick-member", { token: ownerToken, targetId }, (res) => {
      if (!res?.ok) showNotice(res?.error || "Could not remove participant.", "warn");
    });
  }

  function closeRoom() {
    if (!ownerToken) return leaveRoom();
    if (!confirmClose) {
      setConfirmClose(true);
      setTimeout(() => setConfirmClose(false), 4000);
      return;
    }
    socket.emit("close-room", { token: ownerToken }, (result) => {
      if (!result?.ok) return showNotice(result?.error || "Could not close room.", "warn");
      stopCall(false);
      socket.disconnect();
      setRoom(null);
      setMembers([]);
      setMessages([]);
      setOwnerToken("");
      setConfirmClose(false);
      setScreen("home");
      showNotice("Room closed and temporary data cleared.", "info");
    });
  }

  function leaveRoom() {
    stopCall(true);
    socket.emit("leave-room");
    socket.disconnect();
    setRoom(null);
    setMembers([]);
    setMessages([]);
    setOwnerToken("");
    setDrawerOpen(false);
    setScreen("home");
  }

  async function copyRoomValue(type) {
    if (!room?.code) return;
    const text =
      type === "link" ? `${window.location.origin}?code=${room.code}` : room.code;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(""), 1800);
    } catch {
      showNotice(`Share code: ${room.code}`, "info");
    }
  }

  if (screen === "home") {
    return (
      <main className="page">
        <header className="brand">
          <div className="brand-icon">
            <MessageCircle size={20} />
          </div>
          <span>PAN CHAT</span>
          <span className="tag">TEMPORARY ROOMS</span>
        </header>

        <section className="hero">
          <div className="eyebrow">NO ACCOUNT · PRIVATE CODE · ZERO HISTORY</div>
          <h1>
            Your people.
            <br />
            <span>Your room.</span>
          </h1>
          <p>
            Private two-person and group rooms with real-time messaging, file sharing, and audio/video calls that vanish when the room closes.
          </p>
        </section>

        <section className="panel home-panel">
          <label htmlFor="display-name">Your display name</label>
          <input
            id="display-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Alex"
            maxLength={24}
          />

          <div className="section-label">CREATE A ROOM</div>
          <div className="choice-row">
            <button
              type="button"
              className={capacity === "two" ? "choice selected" : "choice"}
              onClick={() => setCapacity("two")}
            >
              <MessageCircle size={17} /> Two people
            </button>
            <button
              type="button"
              className={capacity === "group" ? "choice selected" : "choice"}
              onClick={() => setCapacity("group")}
            >
              <Users size={17} /> Group room
            </button>
          </div>

          {capacity === "group" && (
            <div className="limit-picker">
              <span>Max participants</span>
              <div className="limit-pills">
                {[6, 12, 20, 30].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={groupLimit === n ? "limit-pill active" : "limit-pill"}
                    onClick={() => setGroupLimit(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
          )}

          <button type="button" className="primary full" onClick={createRoom} disabled={Boolean(busyAction)}>
            <Plus size={18} /> {busyAction === "create" ? "Creating room…" : "Create new room"}
          </button>

          <div className="or">
            <span /> OR JOIN WITH CODE <span />
          </div>

          <form className="join-row" onSubmit={joinRoom}>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="ENTER CODE"
              maxLength={8}
              aria-label="Room code"
            />
            <button type="submit" className="primary" disabled={Boolean(busyAction)}>
              {busyAction === "join" ? "Joining…" : "Join room"}
            </button>
          </form>

          {notice.text && (
            <div className={`notice ${notice.tone}`} onClick={clearNotice}>
              {notice.text}
            </div>
          )}
        </section>

        <div className="feature-grid">
          <div>
            <ShieldCheck size={20} />
            <b>Temporary by design</b>
            <small>Messages &amp; shared files clear on close</small>
          </div>
          <div>
            <Paperclip size={20} />
            <b>Rich file sharing</b>
            <small>Images, videos, audio &amp; documents</small>
          </div>
          <div>
            <Video size={20} />
            <b>Audio &amp; video calls</b>
            <small>Peer-to-peer WebRTC with mic &amp; cam controls</small>
          </div>
        </div>

        <footer>PAN CHAT · Temporary rooms for quick private collaboration.</footer>
      </main>
    );
  }

  const isCreator = Boolean(ownerToken);
  const showIncomingCall = callState?.active && !callOn && !callDismissed;

  const sidebarContent = (
    <>
      <div className="side-title">
        <span>IN THIS ROOM</span>
        <span className="count-pill">
          {members.length}/{room?.maxParticipants || 2}
        </span>
      </div>

      <div className="member-list">
        {members.map((m) => {
          const isMe = m.id === socket.id;
          const isRoomCreator = m.id === room?.creatorId;
          return (
            <div className="member" key={m.id}>
              <div className="avatar">{m.name[0]?.toUpperCase() || "?"}</div>
              <div className="member-meta">
                <span className="member-name">
                  {m.name}
                  {isMe ? " (you)" : ""}
                </span>
                {isRoomCreator && (
                  <span className="creator-badge">
                    <Crown size={11} /> Creator
                  </span>
                )}
              </div>
              {isCreator && !isMe ? (
                <button
                  type="button"
                  className="kick-btn"
                  title={`Remove ${m.name}`}
                  onClick={() => kickMember(m.id)}
                >
                  <UserX size={14} />
                </button>
              ) : (
                <i className="online-dot" title="Online" />
              )}
            </div>
          );
        })}
      </div>

      {isCreator && (
        <div className="creator-controls">
          <div className="side-title">
            <span>CREATOR CONTROLS</span>
          </div>
          <button
            type="button"
            className={`control-btn ${room?.locked ? "locked" : ""}`}
            onClick={toggleRoomLock}
          >
            {room?.locked ? <Unlock size={15} /> : <Lock size={15} />}
            {room?.locked ? "Unlock room" : "Lock room"}
          </button>

          <label className="limit-control">
            <span>Participant limit</span>
            <select
              value={room?.maxParticipants || 2}
              onChange={(e) => updateParticipantLimit(Number(e.target.value))}
            >
              {Array.from({ length: 29 }, (_, i) => i + 2)
                .filter((n) => n >= Math.max(2, members.length))
                .map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 2 ? "(Two-person)" : "people"}
                  </option>
                ))}
            </select>
          </label>
        </div>
      )}

      <div className="side-note">
        Share code <b>{room?.code}</b> or copy the invite link. All messages and files clear when the room closes.
      </div>
    </>
  );

  return (
    <main className="chat-page">
      <header className="chat-header">
        <div className="header-left">
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open participants and room settings"
          >
            <Menu size={18} />
            <span>{members.length}</span>
          </button>
          <div className="brand compact">
            <div className="brand-icon">
              <MessageCircle size={18} />
            </div>
            <span className="brand-text">PAN CHAT</span>
          </div>
          {room?.locked && (
            <span className="lock-pill" title="Room is locked by creator">
              <Lock size={12} /> Locked
            </span>
          )}
        </div>

        <div className="room-code">
          <small>CODE</small>
          <b>{room?.code}</b>
          <button type="button" title="Copy code" onClick={() => copyRoomValue("code")}>
            {copiedType === "code" ? <Check size={15} /> : <Copy size={15} />}
          </button>
          <button type="button" title="Copy invite link" onClick={() => copyRoomValue("link")}>
            {copiedType === "link" ? <Check size={15} /> : <LinkIcon size={15} />}
          </button>
        </div>

        <button
          type="button"
          className={`leave ${confirmClose ? "confirm-danger" : ""}`}
          onClick={closeRoom}
        >
          <LogOut size={16} />
          <span>
            {isCreator ? (confirmClose ? "Confirm close?" : "Close room") : "Leave"}
          </span>
        </button>
      </header>

      <div className="chat-layout">
        <aside className="sidebar">{sidebarContent}</aside>

        {drawerOpen && (
          <div className="drawer-backdrop" onClick={() => setDrawerOpen(false)}>
            <aside className="mobile-drawer" onClick={(e) => e.stopPropagation()}>
              <div className="drawer-top">
                <b>Room Info</b>
                <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Close drawer">
                  <X size={18} />
                </button>
              </div>
              {sidebarContent}
            </aside>
          </div>
        )}

        <section
          className={`conversation ${dragActive ? "drag-active" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
        >
          <div className="conversation-top">
            <div>
              <b>
                {room?.maxParticipants === 2 ? "Private 2-Person Room" : `Group Room (${members.length}/${room?.maxParticipants || 30})`}
              </b>
              <small>Messages &amp; files clear automatically on close</small>
            </div>
            <div className="call-actions">
              {callOn ? (
                <button type="button" className="danger" onClick={() => stopCall(true)}>
                  <PhoneOff size={15} /> <span>End call</span>
                </button>
              ) : (
                <>
                  <button type="button" className="audio-btn" onClick={() => startCall("audio")}>
                    <Phone size={15} /> <span>Audio</span>
                  </button>
                  <button type="button" className="video-btn" onClick={() => startCall("video")}>
                    <Video size={15} /> <span>Video</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {showIncomingCall && (
            <div className="incoming-call-banner">
              <div className="incoming-info">
                <span className="pulse-dot" />
                <span>
                  <b>{callState.startedByName || "Someone"}</b> started {callState.mode === "audio" ? "an audio" : "a video"} call
                </span>
              </div>
              <div className="incoming-actions">
                <button type="button" className="audio-btn" onClick={() => startCall("audio")}>
                  <Phone size={14} /> Join Audio
                </button>
                <button type="button" className="video-btn" onClick={() => startCall("video")}>
                  <Video size={14} /> Join Video
                </button>
                <button
                  type="button"
                  className="dismiss-btn"
                  onClick={() => setCallDismissed(true)}
                  aria-label="Dismiss call banner"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {callOn && (
            <div className="video-stage">
              <div className="video-grid">
                <div className="video-tile">
                  {cameraOff ? (
                    <div className="audio-avatar-tile">
                      <div className="call-avatar">{name[0]?.toUpperCase() || "Y"}</div>
                    </div>
                  ) : (
                    <video ref={localVideo} autoPlay muted playsInline />
                  )}
                  <span className="tile-label">
                    You {muted && <MicOff size={11} />}
                    {cameraOff && <VideoOff size={11} />}
                  </span>
                </div>

                {Object.entries(remoteStreams).map(([id, stream]) => (
                  <RemoteMediaTile
                    key={id}
                    stream={stream}
                    name={members.find((m) => m.id === id)?.name || "Participant"}
                    mediaState={peerMediaState[id]}
                  />
                ))}
              </div>

              <div className="call-bar">
                <small>{callStatus}</small>
                <div className="video-tools">
                  <button
                    type="button"
                    className={muted ? "tool-btn active-off" : "tool-btn"}
                    onClick={toggleMute}
                  >
                    {muted ? <MicOff size={15} /> : <Mic size={15} />}
                    <span>{muted ? "Unmute" : "Mute"}</span>
                  </button>
                  <button
                    type="button"
                    className={cameraOff ? "tool-btn active-off" : "tool-btn"}
                    onClick={toggleCamera}
                  >
                    {cameraOff ? <VideoOff size={15} /> : <Video size={15} />}
                    <span>{cameraOff ? "Camera on" : "Camera off"}</span>
                  </button>
                  <button type="button" className="tool-btn end" onClick={() => stopCall(true)}>
                    <PhoneOff size={15} />
                    <span>Leave call</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="messages" ref={listRef}>
            {messages.length === 0 && (
              <div className="empty">
                <MessageCircle size={36} />
                <b>It&apos;s quiet in here</b>
                <span>Send a message, drop a file, or start a call.</span>
              </div>
            )}

            {messages.map((m) => {
              if (m.type === "system") {
                return (
                  <div className="system-message" key={m.id}>
                    {m.text}
                  </div>
                );
              }

              const isMine = m.senderId === socket.id;
              const senderLabel = m.senderName || m.name || "Guest";
              const fileUrl = m.url ? `${API}${m.url}` : "";

              return (
                <div className={`message ${isMine ? "mine" : ""}`} key={m.id}>
                  <small>
                    {senderLabel} ·{" "}
                    {new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </small>
                  {m.type === "file" ? (
                    <FileAttachmentMessage
                      message={m}
                      fileUrl={fileUrl}
                      onPreviewImage={() => setLightbox({ url: fileUrl, name: m.name })}
                    />
                  ) : (
                    <p>{m.text}</p>
                  )}
                </div>
              );
            })}
          </div>

          {notice.text && (
            <div className={`notice inline-notice ${notice.tone}`} onClick={clearNotice}>
              <span>{notice.text}</span>
              <X size={14} />
            </div>
          )}

          <form className="composer" onSubmit={sendMessage}>
            <label className={`attach ${uploading ? "uploading" : ""}`} title={`Attach any file (up to ${maxFileMb} MB)`}>
              <Paperclip size={18} />
              <input
                type="file"
                disabled={uploading}
                onChange={(e) => {
                  sendFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={handlePaste}
              placeholder={uploading ? "Uploading file…" : "Write a message or drop a file…"}
              maxLength={4000}
            />
            <button className="send" type="submit" disabled={!draft.trim()} aria-label="Send message">
              <Send size={18} />
            </button>
          </form>
        </section>
      </div>

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-bar">
              <span>{lightbox.name}</span>
              <div>
                <a href={lightbox.url} download={lightbox.name} target="_blank" rel="noreferrer">
                  <Download size={16} /> Download
                </a>
                <button type="button" onClick={() => setLightbox(null)} aria-label="Close preview">
                  <X size={18} />
                </button>
              </div>
            </div>
            <img src={lightbox.url} alt={lightbox.name} />
          </div>
        </div>
      )}
    </main>
  );
}

function FileAttachmentMessage({ message, fileUrl, onPreviewImage }) {
  const mime = message.mime || "";
  if (mime.startsWith("image/")) {
    return (
      <div className="media-card">
        <img src={fileUrl} alt={message.name} className="msg-image" onClick={onPreviewImage} />
        <div className="media-footer">
          <span>{message.name}</span>
          <a href={fileUrl} download={message.name} target="_blank" rel="noreferrer" title="Download">
            <Download size={14} />
          </a>
        </div>
      </div>
    );
  }

  if (mime.startsWith("video/")) {
    return (
      <div className="media-card">
        <video src={fileUrl} controls playsInline preload="metadata" className="msg-video" />
        <div className="media-footer">
          <span>
            {message.name} · {formatBytes(message.size)}
          </span>
          <a href={fileUrl} download={message.name} target="_blank" rel="noreferrer" title="Download">
            <Download size={14} />
          </a>
        </div>
      </div>
    );
  }

  if (mime.startsWith("audio/")) {
    return (
      <div className="media-card audio-card">
        <audio src={fileUrl} controls preload="metadata" className="msg-audio" />
        <div className="media-footer">
          <span>
            {message.name} · {formatBytes(message.size)}
          </span>
          <a href={fileUrl} download={message.name} target="_blank" rel="noreferrer" title="Download">
            <Download size={14} />
          </a>
        </div>
      </div>
    );
  }

  return (
    <a className="file-card" href={fileUrl} download={message.name} target="_blank" rel="noreferrer">
      <div className="file-icon">{getFileIcon(mime)}</div>
      <div className="file-info">
        <b>{message.name}</b>
        <small>{formatBytes(message.size)}</small>
      </div>
      <Download size={16} className="file-dl" />
    </a>
  );
}

function RemoteMediaTile({ stream, name, mediaState }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && stream) ref.current.srcObject = stream;
  }, [stream]);

  const hasVideo = Boolean(stream?.getVideoTracks()?.length) && !mediaState?.cameraOff;

  return (
    <div className="video-tile">
      <video
        ref={ref}
        autoPlay
        playsInline
        style={hasVideo ? undefined : { position: "absolute", width: 1, height: 1, opacity: 0 }}
      />
      {!hasVideo && (
        <div className="audio-avatar-tile">
          <div className="call-avatar">{name[0]?.toUpperCase() || "?"}</div>
        </div>
      )}
      <span className="tile-label">
        {name} {mediaState?.muted && <MicOff size={11} />}
        {mediaState?.cameraOff && <VideoOff size={11} />}
      </span>
    </div>
  );
}
