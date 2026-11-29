import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getPlayerKey } from '../identity.js';

const EMPTY_Q = { info: null, words: [], total: 0, answer: null, revealedBefore: 0 };
const SERVER_URL = import.meta.env.VITE_SERVER_URL || 'http://localhost:3001';

/** Owns the socket and mirrors the server's room state. The server is the single source of truth. */
export function useGame(roomId, name) {
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [players, setPlayers] = useState([]);
  const [settings, setSettings] = useState(null);
  const [phase, setPhase] = useState('idle');
  const [paused, setPaused] = useState(false);
  const [q, setQ] = useState(EMPTY_Q);
  const [buzzer, setBuzzer] = useState(null);
  const [lastResult, setLastResult] = useState(null);
  const [timer, setTimer] = useState(null); // { endsAt, total } measured on the client clock
  const [prompting, setPrompting] = useState(false);
  const [error, setError] = useState(null);
  const [chat, setChat] = useState([]);
  const [liveChat, setLiveChat] = useState({}); // key -> {name, text} typed but not sent yet
  const [answerText, setAnswerText] = useState(''); // buzzer's answer as typed
  const nameRef = useRef(name);
  nameRef.current = name;
  const key = useRef(getPlayerKey()).current;

  useEffect(() => {
    // CONNECT TO RENDER BACKEND
    const s = io(SERVER_URL, { transports: ['websocket', 'polling'] });
    setSocket(s);

    const startTimer = (ms) => setTimer(ms == null ? null : { endsAt: Date.now() + ms, total: ms });

    const applySnapshot = (st) => {
      setPlayers(st.players);
      setSettings(st.settings);
      setPhase(st.phase);
      setPaused(st.paused);
      setBuzzer(st.buzzer);
      setLastResult(st.lastResult);
      startTimer(st.msLeft);
      setPrompting(false);
      setChat(st.chat || []);
      setLiveChat(
        Object.fromEntries(
          Object.entries(st.live || {}).map(([k, text]) => [k, { name: st.players.find((p) => p.key === k)?.name || '', text }]),
        ),
      );
      setAnswerText('');
      setQ(
        st.question
          ? { info: st.question.info, words: st.question.words, total: st.question.totalWords, answer: st.question.answer, revealedBefore: st.question.revealedCount }
          : EMPTY_Q,
      );
    };

    const join = () =>
      s.emit('room:join', { room: roomId, name: nameRef.current, key }, (res) => {
        if (!res?.ok) return setError(res?.error || 'Could not join room');
        setError(null);
        applySnapshot(res.state);
      });

    s.on('connect', () => { setConnected(true); join(); });
    s.on('disconnect', () => setConnected(false));
    s.on('state', applySnapshot);
    s.on('players', setPlayers);
    s.on('settings', setSettings);
    s.on('paused', setPaused);
    s.on('error:msg', setError);
    s.on('chat:msg', (m) => setChat((c) => [...c.slice(-99), m]));
    s.on('chat:live', ({ key: k, name: n, text }) =>
      setLiveChat((l) => {
        const { [k]: _old, ...rest } = l;
        return text ? { ...rest, [k]: { name: n, text } } : rest;
      }));
    s.on('answer:typing', ({ text }) => setAnswerText(text));

    s.on('question:start', ({ info, totalWords }) => {
      setQ({ info, words: [], total: totalWords, answer: null, revealedBefore: 0 });
      setPhase('reading');
      setBuzzer(null);
      setLastResult(null);
      setPrompting(false);
      setTimer(null);
      setError(null);
      setAnswerText('');
    });
    s.on('word', ({ i, w }) =>
      setQ((prev) => {
        const words = prev.words.slice(0, i);
        words[i] = w;
        return { ...prev, words };
      }),
    );
    s.on('phase', ({ phase: p, msLeft }) => { setPhase(p); startTimer(msLeft); });
    s.on('buzz', ({ key: k, msLeft }) => { setPhase('buzzed'); setBuzzer(k); startTimer(msLeft); setPrompting(false); });
    s.on('prompt', ({ msLeft }) => { setPrompting(true); startTimer(msLeft); });
    s.on('buzz:result', (r) => { setLastResult(r); setPrompting(false); });
    s.on('resume', ({ phase: p }) => { setPhase(p); setBuzzer(null); setTimer(null); });
    s.on('reveal', ({ answer, words, reason }) => {
      setQ((prev) => ({ ...prev, answer, words, revealedBefore: prev.words.length }));
      setPhase('revealed');
      setBuzzer(null);
      setTimer(null);
      if (reason === 'dead') setLastResult({ dead: true });
    });

    return () => s.disconnect();
  }, [roomId, key]);

  const send = useCallback((event, payload) => socket?.emit(event, payload), [socket]);

  return {
    socket, connected, key, players, settings, phase, paused, q, buzzer, lastResult, timer, prompting, error, chat, liveChat, answerText,
    actions: {
      buzz: () => send('game:buzz'),
      answer: (text) => send('game:answer', text),
      next: () => send('game:next'),
      skip: () => send('game:skip'),
      pause: () => send('game:pause'),
      resume: () => send('game:resume'),
      setSettings: (patch) => send('room:settings', patch),
      rename: (n) => send('player:rename', n),
      chatTyping: (t) => send('chat:typing', t),
      chatSend: (t) => send('chat:send', t),
      typing: (t) => send('game:typing', t),
      report: (reason, detail) => new Promise((res) => socket?.emit('game:report', { reason, detail }, res)),
    },
  };
}
