import React from 'react';

export default function BrandMark({ size = 34 }) {
  return (
    <div
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-xl border border-emerald-600/15 bg-white p-1 shadow-sm"
      aria-label="JGM Industries"
    >
      <img
        src="/jgm-logo.png"
        alt="JGM Industries"
        className="h-full w-full object-contain"
      />
    </div>
  );
}
