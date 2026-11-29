import { useCallback, useEffect, useRef, useState } from 'react';

const SPEAK_ON = 0.04; // RMS thresholds with hysteresis so the indicator doesn't flicker
const SPEAK_OFF = 0.02;

// ADDED THIS LINE FOR RENDER BACKEND
const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

/**
 * Mesh WebRTC voice. The Socket.IO server only relays offers/answers/ICE.
 * The player who JOINS the voice channel offers to everyone already in it, so
 * two peers never offer to each other at the same time (no glare handling needed).
 *
 * This hook knows nothing about the game: it never touches buzzing or question state.
 */
export function useVoice(socket) {
  const [joined, setJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState(null);
  const [members, setMembers] = useState([]); // socket ids currently in voice
  const [speaking, setSpeaking] = useState({}); // socketId -> boolean

  const joinedRef = useRef(false);
  const local = useRef(null); // MediaStream
  const pcs = useRef(new Map()); // sid -> RTCPeerConnection
  const pending = useRef(new Map()); // sid -> ICE candidates received before the remote description
  const audios = useRef(new Map()); // sid -> HTMLAudioElement
  const meters = useRef(new Map()); // id -> { analyser, buf, on }
  const ctx = useRef(null);
  const ice = useRef([{ urls: 'stun:stun.l.google.com:19302' }]);
  const selfId = useRef(null);

  const addMeter = useCallback((id, stream) => {
    if (!ctx.current) return;
    const analyser = ctx.current.createAnalyser();
    analyser.fftSize = 512;
    ctx.current.createMediaStreamSource(stream).connect(analyser); // not connected to destination: no echo
    meters.current.set(id, { analyser, buf: new Uint8Array(analyser.fftSize), on: false });
  }, []);

  const closePeer = useCallback((sid) => {
    pcs.current.get(sid)?.close();
    pcs.current.delete(sid);
    pending.current.delete(sid);
    const el = audios.current.get(sid);
    if (el) { el.srcObject = null; el.remove(); }
    audios.current.delete(sid);
    meters.current.delete(sid);
    setSpeaking((s) => { const { [sid]: _gone, ...rest } = s; return rest; });
  }, []);

  const createPeer = useCallback((sid) => {
    closePeer(sid);
    const pc = new RTCPeerConnection({ iceServers: ice.current });
    pcs.current.set(sid, pc);
    local.current.getTracks().forEach((t) => pc.addTrack(t, local.current));

    pc.onicecandidate = (e) => {
      if (e.candidate) socket.emit('voice:signal', { to: sid, data: { candidate: e.candidate } });
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      let el = audios.current.get(sid);
      if (!el) {
        el = document.createElement('audio');
        el.autoplay = true;
        el.playsInline = true;
        document.body.appendChild(el);
        audios.current.set(sid, el);
      }
      el.srcObject = stream;
      el.play().catch(() => {});
      addMeter(sid, stream);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce?.();
    };
    return pc;
  }, [socket, closePeer, addMeter]);

  const leave = useCallback(() => {
    if (joinedRef.current) socket?.emit('voice:leave');
    joinedRef.current = false;
    [...pcs.current.keys()].forEach(closePeer);
    local.current?.getTracks().forEach((t) => t.stop());
    local.current = null;
    meters.current.clear();
    ctx.current?.close().catch(() => {});
    ctx.current = null;
    setJoined(false);
    setSpeaking({});
  }, [socket, closePeer]);

  const join = useCallback(async () => {
    if (!socket || joinedRef.current) return;
    setError(null);
    try {
      // UPDATED THIS FETCH TO USE SERVER_URL
      const cfg = await fetch(`${SERVER_URL}/api/config`).then((r) => r.json()).catch(() => null);
      if (cfg?.iceServers) ice.current = cfg.iceServers;

      local.current = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      ctx.current = new (window.AudioContext || window.webkitAudioContext)();
      await ctx.current.resume();
      addMeter('self', local.current);
      local.current.getAudioTracks().forEach((t) => (t.enabled = !muted));

      const res = await new Promise((resolve) => socket.emit('voice:join', {}, resolve));
      if (!res?.ok) throw new Error(res?.error || 'Could not join voice');
      selfId.current = res.self;
      joinedRef.current = true;
      setJoined(true);

      // We are the newcomer: offer to everyone already in the channel.
      for (const sid of res.peers) {
        const pc = createPeer(sid);
        await pc.setLocalDescription(await pc.createOffer());
        socket.emit('voice:signal', { to: sid, data: { sdp: pc.localDescription } });
      }
    } catch (err) {
      leave();
      setError(err.name === 'NotAllowedError' ? 'Microphone permission was denied.' : err.message || 'Voice failed to start');
    }
  }, [socket, createPeer, leave, addMeter, muted]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    local.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  }, [muted]);

  // Signaling listeners
  useEffect(() => {
    if (!socket) return;

    const onSignal = async ({ from, data }) => {
      if (!joinedRef.current || !data) return;
      try {
        if (data.sdp?.type === 'offer') {
          const pc = createPeer(from); // always start fresh on a new offer
          await pc.setRemoteDescription(data.sdp);
          for (const c of pending.current.get(from) || []) await pc.addIceCandidate(c).catch(() => {});
          pending.current.delete(from);
          await pc.setLocalDescription(await pc.createAnswer());
          socket.emit('voice:signal', { to: from, data: { sdp: pc.localDescription } });
        } else if (data.sdp?.type === 'answer') {
          const pc = pcs.current.get(from);
          if (pc && pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(data.sdp);
            for (const c of pending.current.get(from) || []) await pc.addIceCandidate(c).catch(() => {});
            pending.current.delete(from);
          }
        } else if (data.candidate) {
          const pc = pcs.current.get(from);
          if (pc?.remoteDescription) await pc.addIceCandidate(data.candidate).catch(() => {});
          else pending.current.set(from, [...(pending.current.get(from) || []), data.candidate]);
        }
      } catch (err) {
        console.warn('voice signaling error', err);
      }
    };

    const onMembers = (list) => {
      setMembers(list);
      for (const sid of [...pcs.current.keys()]) if (!list.includes(sid)) closePeer(sid);
    };
    const onDisconnect = () => leave();

    socket.on('voice:signal', onSignal);
    socket.on('voice:members', onMembers);
    socket.on('disconnect', onDisconnect);
    return () => {
      socket.off('voice:signal', onSignal);
      socket.off('voice:members', onMembers);
      socket.off('disconnect', onDisconnect);
    };
  }, [socket, createPeer, closePeer, leave]);

  // Audio-level detection loop (local analysis only; nothing is sent to the server)
  useEffect(() => {
    if (!joined) return;
    const id = setInterval(() => {
      const next = {};
      let changed = false;
      for (const [mid, m] of meters.current) {
        m.analyser.getByteTimeDomainData(m.buf);
        let sum = 0;
        for (const v of m.buf) { const d = (v - 128) / 128; sum += d * d; }
        const rms = Math.sqrt(sum / m.buf.length);
        const on = mid === 'self' && muted ? false : m.on ? rms > SPEAK_OFF : rms > SPEAK_ON;
        if (on !== m.on) changed = true;
        m.on = on;
        next[mid === 'self' ? selfId.current : mid] = on;
      }
      if (changed) setSpeaking(next);
    }, 100);
    return () => clearInterval(id);
  }, [joined, muted]);

  useEffect(() => () => leave(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { joined, muted, error, members, speaking, selfId: selfId.current, join, leave, toggleMute };
}
