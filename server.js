const path = require("path");
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, "public")));

const rooms = new Map(); // roomId -> Map(socketId -> { name })

function serializeRooms() {
  // Only list non-empty rooms
  return Array.from(rooms.entries())
    .filter(([, members]) => members.size > 0)
    .map(([id, members]) => ({ id, count: members.size }));
}

function broadcastRooms() {
  io.emit("rooms:update", serializeRooms());
}

io.on("connection", (socket) => {
  // Send initial room list
  socket.emit("rooms:update", serializeRooms());

  // Client can request a refresh (optional)
  socket.on("rooms:get", () => {
    socket.emit("rooms:update", serializeRooms());
  });

  // Join a room
  socket.on("join", ({ roomId, name }) => {
    socket.data.roomId = roomId;
    socket.data.name = (name || "Guest").slice(0, 40);

    socket.join(roomId);

    if (!rooms.has(roomId)) rooms.set(roomId, new Map());
    const room = rooms.get(roomId);

    // Send the new peer a list of existing peers
    const existingPeers = Array.from(room.entries()).map(([id, info]) => ({
      id,
      name: info.name,
    }));
    socket.emit("peers", existingPeers);

    // Inform others
    socket.to(roomId).emit("peer:joined", { id: socket.id, name: socket.data.name });

    // Track this peer
    room.set(socket.id, { name: socket.data.name });

    // Update lobby list
    broadcastRooms();
  });

  // Relay WebRTC signaling data
  socket.on("signal", ({ to, data }) => {
    io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    room.delete(socket.id);
    socket.to(roomId).emit("peer:left", { id: socket.id });
    if (room.size === 0) rooms.delete(roomId);

    // Update lobby list
    broadcastRooms();
  });
});

const PORT = process.env.PORT || 4000; // changed from 3000
server.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ Server running at http://localhost:${PORT}`);
});
