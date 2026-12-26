'use client';

import { useEffect, useState } from 'react';

/** Splash screen built from the exact M-ID logo image, with a slower
 *  left-running loader line placed under the "m". */
export default function Splash() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 7200);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="m-id-splash" role="presentation">
      <svg
        className="m-id-splash-svg"
        viewBox="0 0 1814 835"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Exact logo artwork, cropped to its content bounds. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <image href="/m-id-logo-transparent.png" x="-34" y="-546" width="2000" height="2000" />

        <defs>
          <linearGradient id="m-id-loader-gradient" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#f6034f" />
            <stop offset="34%" stopColor="#faca04" />
            <stop offset="67%" stopColor="#0252d1" />
            <stop offset="100%" stopColor="#0fbc90" />
          </linearGradient>
        </defs>

        {/* Centered track and right-filling loader using the logo colors. */}
        <rect x="597" y="785" width="620" height="10" rx="5" fill="#e3e7ec" />
        <rect x="597" y="785" width="0" height="10" rx="5" fill="url(#m-id-loader-gradient)">
          <animate
            attributeName="width"
            values="0;620"
            dur="7s"
            repeatCount="indefinite"
          />
        </rect>
      </svg>
    </div>
  );
}
