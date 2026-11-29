import React from 'react';

/** Join/leave, mute toggle and a speaking indicator per participant. Purely presentational. */
export default function VoicePanel({ voice, players, mySocketId }) {
  const { joined, muted, error, members, speaking, join, leave, toggleMute } = voice;
  const nameFor = (sid) => (sid === mySocketId ? 'You' : players.find((p) => p.socketId === sid)?.name || 'Someone');

  return (
    <section className="card">
      <div className="row between">
        <h3>Voice chat</h3>
        <span className="muted small">{members.length} connected</span>
      </div>

      {!joined ? (
        <button className="primary" onClick={join}>🎙 Join Voice</button>
      ) : (
        <div className="row gap">
          <button onClick={toggleMute} className={muted ? 'danger' : ''}>{muted ? '🔇 Unmute' : '🎙 Mute'}</button>
          <button onClick={leave}>Leave</button>
        </div>
      )}
      {error && <p className="error small">{error}</p>}

      {members.length > 0 && (
        <ul className="voice-list">
          {members.map((sid) => (
            <li key={sid} className={speaking[sid] ? 'speaking' : ''}>
              <span className="dot" /> {nameFor(sid)}{sid === mySocketId && muted ? ' (muted)' : ''}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">Audio goes directly between players. Mic is never on until you join.</p>
    </section>
  );
}
