import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { initTheme } from './theme.js';
import './styles.css';

initTheme(); // set the saved theme before the first paint of React content

createRoot(document.getElementById('root')).render(<App />);
