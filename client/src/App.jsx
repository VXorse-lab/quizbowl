import React, { useState } from 'react';
import GameRoom from './components/GameRoom.jsx';
import Brand from './components/Brand.jsx';
import Backdrop from './components/Backdrop.jsx';
import ThemeSwitcher from './components/ThemeSwitcher.jsx';
import { getSavedName, saveName } from './identity.js';

const roomFromPath = () => {
  const m = window.location.pathname.match(/^\/r\/([a-z0-9-]{1,32})$/i);
  return m ? m[1].toLowerCase() : null;
};

const randomRoom = () =>
  ['sankofa', 'volta', 'accra', 'kumasi', 'adowa', 'cape-coast'][Math.floor(Math.random() * 6)] + '-' + Math.floor(Math.random() * 900 + 100);

export default function App() {
  const [room, setRoom] = useState(roomFromPath());
  const [name, setName] = useState(getSavedName());
  const [roomInput, setRoomInput] = useState(randomRoom());

  if (room && name) return <GameRoom roomId={room} name={name} onNameChange={(n) => { saveName(n); setName(n); }} />;

  const go = (e) => {
    e.preventDefault();
    const r = (room || roomInput).trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 32);
    const n = name.trim();
    if (!r || !n) return;
    saveName(n);
    setName(n);
    window.history.pushState({}, '', `/r/${r}`);
    setRoom(r);
  };

  return (
    <div className="landing">
      <Backdrop />
      <div className="kente" aria-hidden="true" />
      <div className="landing-theme"><ThemeSwitcher /></div>
      <main className="landing-grid">
        <section className="landing-hero">
          <Brand />
          <h1>Akwaaba.<br />Pick a room and buzz in.</h1>
          <p className="lede">
            Live quizbowl with your friends, classmates and quiz club. Race to the buzzer, argue the answer in chat,
            or talk it out on voice.
          </p>
        </section>

        <form onSubmit={go} className="landing-card">
          <label>Your name
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="e.g. Ama" />
          </label>
          {!room && (
            <label>Room name
              <input value={roomInput} onChange={(e) => setRoomInput(e.target.value)} maxLength={32} />
            </label>
          )}
          {room && <p className="muted">You're joining <b>{room}</b>.</p>}
          <button className="primary big" type="submit" disabled={!name.trim()}>Enter room</button>
          <p className="muted small">Share the room link and anyone can join. No account needed.</p>
        </form>
      </main>
    </div>
  );
}
