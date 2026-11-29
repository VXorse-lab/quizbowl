import React from 'react';

/**
 * Decorative page background. Purely visual (aria-hidden, no pointer events).
 * Layers: drifting colour glows, an Adinkra-style lattice, a ghosted black star, fine grain.
 */
export default function Backdrop() {
  return (
    <div className="backdrop" aria-hidden="true">
      <div className="bd-orb bd-orb-green" />
      <div className="bd-orb bd-orb-gold" />
      <div className="bd-orb bd-orb-red" />
      <div className="bd-lattice" />
      <svg className="bd-star" viewBox="0 0 100 100">
        <polygon points="50,6 61.8,38.2 96,38.6 68.6,59.2 79,92 50,72 21,92 31.4,59.2 4,38.6 38.2,38.2" />
        <circle cx="50" cy="50" r="47" />
      </svg>
      <div className="bd-grain" />
    </div>
  );
}
