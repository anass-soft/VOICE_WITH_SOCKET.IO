const socket = io("https://voicewithsocketio-production.up.railway.app/?room=1", {
  path: "/socket.io",
  transports: ["websocket", "polling"],
  withCredentials: true
});

// DOM
const lobby = document.getElementById("lobby");
const inroom = document.getElementById("inroom");

const roomListEl = document.getElementById("roomList");
const refreshRoomsBtn = document.getElementById("refreshRooms");

const joinForm = document.getElementById("join-form");
const nameInput = document.getElementById("name");
const roomInput = document.getElementById("room");

const peersDiv = document.getElementById("peers");
const localAudio = document.getElementById("localAudio");

const muteBtn = document.getElementById("muteBtn");
const leaveBtn = document.getElementById("leaveBtn");
const statusEl = document.getElementById("status");

const roomLinkInput = document.getElementById("roomLink");
const copyLinkBtn = document.getElementById("copyLinkBtn");

let localStream = null;
let roomId = null;
let displayName = null;

const pcs = new Map();       // peerId -> RTCPeerConnection
const audioEls = new Map();  // peerId -> HTMLAudioElement

const rtcConfig = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

// ============ Lobby: render and actions ============
function renderRooms(rooms) {
  roomListEl.innerHTML = "";
  if (!rooms || rooms.length === 0) {
    roomListEl.classList.add("empty");
    roomListEl.innerHTML = `<div class="empty-state">No active rooms yet — create one!</div>`;
    return;
  }
  roomListEl.classList.remove("empty");

  rooms.forEach(({ id, count }) => {
    const item = document.createElement("div");
    item.className = "room-item";

    const left = document.createElement("div");
    left.className = "room-meta";
    const idEl = document.createElement("div");
    idEl.className = "room-id";
    idEl.textContent = id;
    const countEl = document.createElement("div");
    countEl.className = "room-count";
    countEl.textContent = `${count} online`;
    left.appendChild(idEl);
    left.appendChild(countEl);

    const actions = document.createElement("div");
    actions.className = "room-actions";
    const joinBtn = document.createElement("button");
    joinBtn.className = "room-action";
    joinBtn.textContent = "Join";
    joinBtn.onclick = () => {
      roomInput.value = id;
      joinForm.requestSubmit();
    };
    const linkBtn = document.createElement("button");
    linkBtn.className = "room-action ghost";
    linkBtn.textContent = "Copy link";
    linkBtn.onclick = () => copyRoomLink(id);
    actions.appendChild(joinBtn);
    actions.appendChild(linkBtn);

    item.appendChild(left);
    item.appendChild(actions);
    roomListEl.appendChild(item);
  });
}

function roomUrl(id) {
  const url = new URL(window.location.href);
  url.searchParams.set("room", id);
  return url.toString();
}

async function copyRoomLink(id) {
  try {
    await navigator.clipboard.writeText(roomUrl(id));
    toast("Link copied!");
  } catch {
    alert("Copy failed—select and copy manually:\n" + roomUrl(id));
  }
}

function toast(msg) {
  statusEl.textContent = msg;
  setTimeout(() => setStatus(`Connections: ${pcs.size}`), 1500);
}

// ============ In-room helpers ============
function setStatus(text) { statusEl.textContent = text; }

function addPeerCard(peerId, name) {
  let card = document.getElementById(`peer-${peerId}`);
  if (card) return card;
  card = document.createElement("div");
  card.className = "peer";
  card.id = `peer-${peerId}`;
  const label = document.createElement("div");
  label.className = "name";
  label.textContent = name || peerId;
  const audio = document.createElement("audio");
  audio.autoplay = true;
  audio.playsInline = true;
  card.appendChild(label);
  card.appendChild(audio);
  peersDiv.appendChild(card);
  audioEls.set(peerId, audio);
  return card;
}
function removePeerCard(peerId) {
  const el = document.getElementById(`peer-${peerId}`);
  if (el) el.remove();
  audioEls.delete(peerId);
}

function createPC(peerId) {
  const pc = new RTCPeerConnection(rtcConfig);

  // Send our mic
  localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      socket.emit("signal", { to: peerId, data: { candidate: e.candidate } });
    }
  };

  pc.ontrack = (e) => {
    const stream = e.streams[0];
    const audioEl = audioEls.get(peerId);
    if (audioEl) {
      audioEl.srcObject = stream;
      audioEl.play().catch(() => { /* needs user gesture on some browsers */ });
    }
  };

  pc.onconnectionstatechange = () => {
    setStatus(`Connections: ${pcs.size} — ${pc.connectionState}`);
  };

  pcs.set(peerId, pc);
  return pc;
}

async function handleSignal({ from, data }) {
  let pc = pcs.get(from);
  if (!pc) {
    pc = createPC(from);
    addPeerCard(from, `(connecting...)`);
  }

  if (data.sdp) {
    if (data.sdp.type === "offer") {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      socket.emit("signal", { to: from, data: { sdp: pc.localDescription } });
    } else if (data.sdp.type === "answer") {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
    }
  } else if (data.candidate) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
    } catch (err) {
      console.error("Error adding ICE candidate", err);
    }
  }
}

async function callPeer(peerId, peerName) {
  addPeerCard(peerId, peerName);
  const pc = createPC(peerId);
  const offer = await pc.createOffer({ offerToReceiveAudio: true });
  await pc.setLocalDescription(offer);
  socket.emit("signal", { to: peerId, data: { sdp: pc.localDescription } });
}

function cleanupPeer(peerId) {
  const pc = pcs.get(peerId);
  if (pc) {
    pc.onicecandidate = null;
    pc.ontrack = null;
    try { pc.close(); } catch {}
  }
  pcs.delete(peerId);
  removePeerCard(peerId);
  setStatus(`Connections: ${pcs.size}`);
}

function showInRoomUI(id) {
  lobby.classList.add("hidden");
  inroom.classList.remove("hidden");
  const link = roomUrl(id);
  roomLinkInput.value = link;
}

function leaveRoom() {
  // A simple "hard leave": reload to go back to the lobby cleanly.
  window.location.href = window.location.origin;
}

// ============ Events ============

// Lobby refresh
refreshRoomsBtn.addEventListener("click", () => {
  socket.emit("rooms:get");
});

// Join flow
joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  displayName = (nameInput.value || "Guest").trim();
  roomId = roomInput.value.trim();
  if (!roomId) return;

  // Mic access
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localAudio.srcObject = localStream;
    muteBtn.disabled = false;
  } catch (err) {
    alert("Microphone permission is required for voice chat.");
    console.error(err);
    return;
  }

  // Join
  socket.emit("join", { roomId, name: displayName });

  // UI
  showInRoomUI(roomId);
  setStatus("Joined. Waiting for peers…");
});

// URL param auto-fill (?room=xyz)
(function autofillFromURL() {
  const url = new URL(window.location.href);
  const paramRoom = url.searchParams.get("room");
  if (paramRoom) {
    roomInput.value = paramRoom;
  }
})();

// Mute / Unmute
muteBtn.addEventListener("click", () => {
  if (!localStream) return;
  const track = localStream.getAudioTracks()[0];
  track.enabled = !track.enabled;
  muteBtn.textContent = track.enabled ? "Mute" : "Unmute";
});

// Copy room link
copyLinkBtn.addEventListener("click", async () => {
  if (!roomId) return;
  try {
    await navigator.clipboard.writeText(roomUrl(roomId));
    toast("Link copied!");
  } catch {
    alert("Copy failed—select and copy manually:\n" + roomUrl(roomId));
  }
});

// Leave
leaveBtn.addEventListener("click", leaveRoom);

// Socket.IO
socket.on("rooms:update", (rooms) => {
  renderRooms(rooms);
});

socket.on("peers", async (peers) => {
  // New peer should initiate offers to existing peers
  for (const p of peers) {
    await callPeer(p.id, p.name);
  }
  setStatus(`Connections: ${pcs.size}`);
});

socket.on("peer:joined", ({ id, name }) => {
  // Existing peers wait for the newcomer to send an offer
  addPeerCard(id, name);
  setStatus(`Peer joined: ${name} (${id})`);
});

socket.on("peer:left", ({ id }) => {
  cleanupPeer(id);
});

socket.on("signal", handleSignal);
