import React from 'react';

/** Black star of Ghana in a gold ring, with the wordmark. */
export default function Brand({ small }) {
  return (
    <span className={`brand ${small ? 'brand-sm' : ''}`}>
      <svg viewBox="0 0 40 40" aria-hidden="true" className="brand-mark">
        <circle cx="20" cy="20" r="18.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <polygon points="20,7 23.2,16.2 33,16.3 25.2,22.1 28.1,31.5 20,25.9 11.9,31.5 14.8,22.1 7,16.3 16.8,16.2" fill="currentColor" />
      </svg>
      <span className="brand-name">Quizbowl Room</span>
    </span>
  );
}
