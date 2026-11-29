// WebRTC signaling ONLY. Audio flows peer-to-peer (mesh); this module just relays
// offers / answers / ICE candidates between sockets in the same room.
// It shares nothing with room.js, so voice cannot affect buzzing or reading.

export const MAX_VOICE_PEERS = 8;

const members = new Map(); // roomId -> Set<socketId>

const roomOf = (socket) => socket.data.roomId;

export const voiceMembers = (roomId) => [...(members.get(roomId) || [])];

function broadcastMembers(io, roomId) {
  io.to(roomId).emit('voice:members', voiceMembers(roomId));
}

export function registerVoice(io, socket) {
  socket.on('voice:join', (_payload, ack) => {
    const roomId = roomOf(socket);
    if (!roomId || typeof ack !== 'function') return;
    let set = members.get(roomId);
    if (!set) members.set(roomId, (set = new Set()));
    if (!set.has(socket.id) && set.size >= MAX_VOICE_PEERS) return ack({ ok: false, error: 'Voice channel is full' });

    const peers = [...set].filter((id) => id !== socket.id); // the joiner will send offers to these
    set.add(socket.id);
    ack({ ok: true, peers, self: socket.id });
    broadcastMembers(io, roomId);
  });

  socket.on('voice:leave', () => leave(io, socket));

  // { to: socketId, data: { sdp } | { candidate } }
  socket.on('voice:signal', (msg) => {
    const roomId = roomOf(socket);
    const set = members.get(roomId);
    if (!set || !msg || typeof msg.to !== 'string') return;
    if (!set.has(socket.id) || !set.has(msg.to)) return; // both ends must be in this room's voice channel
    io.to(msg.to).emit('voice:signal', { from: socket.id, data: msg.data });
  });
}

export function leave(io, socket) {
  const roomId = roomOf(socket);
  const set = members.get(roomId);
  if (!set || !set.delete(socket.id)) return;
  if (set.size === 0) members.delete(roomId);
  broadcastMembers(io, roomId);
}
