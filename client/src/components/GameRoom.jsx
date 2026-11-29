import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useGame } from '../hooks/useGame.js';
import { useVoice } from '../hooks/useVoice.js';
import SubjectFilter from './SubjectFilter.jsx';
import VoicePanel from './VoicePanel.jsx';
import Brand from './Brand.jsx';
import Backdrop from './Backdrop.jsx';
import ThemeSwitcher from './ThemeSwitcher.jsx';
import { getJSON } from '../api.js';

function Countdown({ timer }) {
  const [, force] = useState(0);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => force((n) => n + 1), 100);
    return () => clearInterval(id);
  }, [timer]);
  if (!timer) return null;
  const left = Math.max(0, timer.endsAt - Date.now());
  return (
    <div className="bar"><div style={{ width: `${(left / timer.total) * 100}%` }} /></div>
  );
}

export default function GameRoom({ roomId, name, onNameChange }) {
  const game = useGame(roomId, name);
  const { socket, connected, key, players, settings, phase, paused, q, buzzer, lastResult, timer, prompting, error, chat, liveChat, answerText, actions } = game;
  const voice = useVoice(socket); // independent of the game: shares only the socket
  const [tree, setTree] = useState(null);
  const [treeStatus, setTreeStatus] = useState('loading'); // loading | ready | error
  const [treeError, setTreeError] = useState('');
  const [showFilter, setShowFilter] = useState(false);
  const [guess, setGuess] = useState('');
  const inputRef = useRef(null);
  const chatRef = useRef(null);
  const chatEnd = useRef(null);
  const [chatText, setChatText] = useState('');
  const [expanded, setExpanded] = useState(null);
  const [reporting, setReporting] = useState(false);
  const [reportMsg, setReportMsg] = useState('');

  const loadSubjects = useCallback(() => {
    setTreeStatus('loading');
    setTreeError('');
    getJSON('/api/subjects', { validate: (d) => Array.isArray(d?.categories) })
      .then((t) => { setTree(t); setTreeStatus('ready'); })
      .catch((e) => { setTreeError(e.message); setTreeStatus('error'); });
  }, []);
  useEffect(() => { loadSubjects(); }, [loadSubjects]);

  const iAmBuzzer = buzzer === key;
  const buzzerName = players.find((p) => p.key === buzzer)?.name;
  const canBuzz = (phase === 'reading' || phase === 'tail') && !paused;
  const live = phase === 'reading' || phase === 'tail';

  useEffect(() => {
    if (iAmBuzzer) { setGuess(''); inputRef.current?.focus(); }
  }, [iAmBuzzer]);
  useEffect(() => { if (prompting && iAmBuzzer) { setGuess(''); inputRef.current?.focus(); } }, [prompting, iAmBuzzer]);

  useEffect(() => { chatEnd.current?.scrollIntoView({ block: 'nearest' }); }, [chat]);

  // Protobowl shortcuts: Space buzz/start, S/N/J next or skip, P/R pause-resume, C or / or Enter = chat
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (e.code === 'Space') {
        e.preventDefault();
        if (canBuzz) actions.buzz();
        else if (phase === 'idle' || phase === 'revealed') actions.next();
      } else if (k === 'n' || k === 's' || k === 'j') {
        if (phase === 'idle' || phase === 'revealed') actions.next();
        else if (phase !== 'buzzed') actions.skip();
      } else if (k === 'p' || k === 'r') (paused ? actions.resume() : actions.pause());
      else if (k === 'c' || k === '/' || (e.key === 'Enter' && !iAmBuzzer)) { e.preventDefault(); chatRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canBuzz, phase, paused, iAmBuzzer, actions]);

  const onChatChange = (e) => { setChatText(e.target.value); actions.chatTyping(e.target.value); };
  const sendChat = (e) => { e.preventDefault(); actions.chatSend(chatText); setChatText(''); chatRef.current?.blur(); };
  const sendReport = async (reason) => {
    const res = await actions.report(reason, '');
    setReportMsg(res?.ok ? 'Thanks — reported.' : res?.error || 'Could not report');
    setTimeout(() => { setReporting(false); setReportMsg(''); }, 1200);
  };

  const submit = (e) => { e.preventDefault(); actions.answer(guess); setGuess(''); };

  const info = q.info;
  const revealedWords = q.words.slice(0, q.revealedBefore || q.words.length);
  const restWords = phase === 'revealed' ? q.words.slice(q.revealedBefore) : [];
  const me = players.find((p) => p.key === key);

  return (
    <div className="room">
      <Backdrop />
      <div className="kente" aria-hidden="true" />
      <header className="topbar">
        <Brand small />
        <div className="row gap wrap">
          <ThemeSwitcher />
          <span className="chip room-chip">Room {roomId}</span>
          <button className="link" onClick={() => navigator.clipboard?.writeText(window.location.href)}>Copy invite link</button>
          <span className={`pill ${connected ? 'ok' : 'bad'}`}>{connected ? 'Connected' : 'Reconnecting'}</span>
          <input className="name-input" aria-label="Your name" defaultValue={name} maxLength={24}
            onBlur={(e) => { const n = e.target.value.trim(); if (n && n !== name) { onNameChange(n); actions.rename(n); } }} />
        </div>
      </header>

      {error && <div className="banner error">{error}</div>}

      <div className="layout">
        <main className="col">
          <section className="card question-card">
            <div className="chips">
              {info
                ? [info.category, info.subcategory, info.difficulty, [info.tournament, info.year].filter(Boolean).join(' '), info.round && `Round ${info.round}`, info.num && `Question ${info.num}`]
                    .filter(Boolean).map((t, i) => <span className="chip" key={i}>{t}</span>)
                : <span className="chip">Waiting to start</span>}
            </div>

            <p className="qtext">
              {revealedWords.map((w, i) => <span key={i} className={/^\(\*\)$/.test(w) ? 'power' : ''}>{w} </span>)}
              {restWords.length > 0 && <span className="rest">{restWords.join(' ')}</span>}
              {phase === 'idle' && <button className="primary big" onClick={actions.next}>Start the game <kbd>Space</kbd></button>}
            </p>

            <Countdown timer={timer} />

            {phase === 'buzzed' && (
              <div className="buzzbox">
                <b>{iAmBuzzer ? 'You buzzed!' : `${buzzerName ?? 'Someone'} buzzed`}</b>
                {iAmBuzzer ? (
                  <form onSubmit={submit} className="row gap">
                    <input ref={inputRef} value={guess} onChange={(e) => { setGuess(e.target.value); actions.typing(e.target.value); }} maxLength={200} placeholder={prompting ? 'Prompted — be more specific' : 'Type your answer'} autoComplete="off" />
                    <button className="primary" type="submit">Answer</button>
                  </form>
                ) : <span className="muted"> — your input is locked.{answerText && <> Typing: <i>{answerText}</i></>}</span>}
              </div>
            )}

            {lastResult && !lastResult.dead && (
              <div className={`result ${lastResult.correct ? 'good' : 'badr'}`}>
                {lastResult.name}: “{lastResult.given || '(no answer)'}” — {lastResult.correct ? (lastResult.power ? 'POWER ' : '') + 'correct' : 'incorrect'} ({lastResult.points > 0 ? '+' : ''}{lastResult.points})
              </div>
            )}
            {lastResult?.dead && <div className="result badr">Nobody buzzed. The answer is below.</div>}
            {phase === 'revealed' && q.answer && <div className="answer">Answer: <b>{q.answer}</b></div>}
            {phase === 'tail' && <div className="muted small">All words read. Last chance to buzz.</div>}
            {paused && <div className="muted small">Paused</div>}

            {phase === 'revealed' && (
              <div className="small">
                {reporting ? (reportMsg || ['wrong answer', 'bad category', 'broken question', 'other'].map((r) => <button key={r} className="link" onClick={() => sendReport(r)}>{r}</button>))
                  : <button className="link" onClick={() => setReporting(true)}>Report this question</button>}
              </div>
            )}

            <div className="row gap controls">
              <button className={`primary big buzz ${canBuzz ? 'ready' : ''}`} disabled={!canBuzz} onClick={actions.buzz}>Buzz <kbd>Space</kbd></button>
              <button disabled={phase !== 'idle' && phase !== 'revealed'} onClick={actions.next}>Next <kbd>N</kbd></button>
              <button disabled={phase === 'buzzed'} onClick={actions.skip}>Skip <kbd>S</kbd></button>
              <button disabled={!live && !paused} onClick={paused ? actions.resume : actions.pause}>{paused ? 'Resume' : 'Pause'} <kbd>P</kbd></button>
            </div>
          </section>

          <section className="card">
            <div className="row between">
              <h3>Room settings</h3>
              <button onClick={() => setShowFilter((v) => !v)}>{showFilter ? 'Hide' : 'Subject Filter'}</button>
            </div>
            {settings && (
              <label className="speed">Reading speed: {Math.round(60000 / settings.msPerWord)} words/min
                <input type="range" min="100" max="500" step="10" value={Math.round(60000 / settings.msPerWord)}
                  onChange={(e) => actions.setSettings({ msPerWord: Math.round(60000 / Number(e.target.value)) })} />
              </label>
            )}
            {settings && !showFilter && (
              <p className="muted small">
                {settings.filter.categories.length ? settings.filter.categories.join(', ') : 'All subjects'}
                {settings.filter.excludedSubcategories.length ? ` — excluding ${settings.filter.excludedSubcategories.join(', ')}` : ''}
              </p>
            )}
            {showFilter && <SubjectFilter tree={tree} status={treeStatus} error={treeError} onRetry={loadSubjects} filter={settings?.filter} onApply={(f) => { actions.setSettings({ filter: f }); setShowFilter(false); }} />}
          </section>
        </main>

        <aside className="col">
          <section className="card">
            <h3>Scoreboard</h3>
            <table className="scores">
              <thead><tr><th>Player</th><th title="Powers">P</th><th title="Correct">✓</th><th title="Negs">✗</th><th>Pts</th></tr></thead>
              <tbody>
                {players.map((p) => (
                  <React.Fragment key={p.key}>
                  <tr onClick={() => setExpanded(expanded === p.key ? null : p.key)} style={{ cursor: 'pointer' }} className={`${p.online ? '' : 'offline'} ${p.key === buzzer ? 'buzzing' : ''}`}>
                    <td><span className={`dot ${voice.speaking[p.socketId] ? 'on' : ''}`} /> {p.name}{p.key === key ? ' (you)' : ''}</td>
                    <td>{p.power}</td><td>{p.correct}</td><td>{p.neg}</td><td><b>{p.score}</b></td>
                  </tr>
                  {expanded === p.key && <tr className="detail"><td colSpan={5} className="muted small">{p.online ? 'Online' : 'Offline'} · {p.power} powers · {p.correct} correct · {p.neg} negs · {p.correct + p.neg} answered</td></tr>}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
            <p className="muted small">+15 power · +10 correct · −5 wrong interrupt</p>
          </section>

          <section className="card chat">
            <h3>Chat</h3>
            <div className="chat-log">
              {chat.map((m, i) => <div key={i}><b>{m.name}:</b> {m.text}</div>)}
              {Object.entries(liveChat).filter(([k]) => k !== key).map(([k, l]) => <div key={k} className="muted"><b>{l.name}:</b> {l.text}<span className="caret">▍</span></div>)}
              <div ref={chatEnd} />
            </div>
            <form onSubmit={sendChat}>
              <input ref={chatRef} value={chatText} onChange={onChatChange} maxLength={300} placeholder="Press C or / to chat, Enter to send" autoComplete="off"
                onKeyDown={(e) => { if (e.key === 'Escape') { setChatText(''); actions.chatTyping(''); e.target.blur(); } }} />
            </form>
          </section>

          <VoicePanel voice={voice} players={players} mySocketId={me?.socketId} />
        </aside>
      </div>
    </div>
  );
}
