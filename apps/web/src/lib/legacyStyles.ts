import type { CSSProperties } from 'react';

/**
 * The inline-style tokens the SDK removed in 2.0. They originated in this SPA
 * (the admin tables and team sections are still inline-styled), so they live
 * here now; `@rexezuge/web` owns only the Tailwind class helpers over
 * `styles.css`. Keeping the values byte-for-byte preserves the existing UI
 * while the kit drops its deprecated surface.
 */
const palette = {
  cardBg: '#1e2433',
  inputBg: '#252d3d',
  border: '#374151',
  blue: '#2563eb',
  green: '#16a34a',
} as const;

const cardStyle: CSSProperties = {
  background: palette.cardBg,
  borderRadius: '12px',
  padding: '24px',
};

const inputStyle: CSSProperties = {
  width: '100%',
  padding: '12px',
  background: palette.inputBg,
  borderRadius: '8px',
  border: `1px solid ${palette.border}`,
  color: '#ffffff',
  outline: 'none',
  boxSizing: 'border-box',
  transition: 'border-color 0.15s',
};

const tableCardStyle: CSSProperties = {
  background: palette.cardBg,
  borderRadius: '12px',
  overflow: 'hidden',
};

const thStyle: CSSProperties = {
  textAlign: 'left',
  padding: '12px',
  background: palette.inputBg,
  color: '#9ca3af',
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  fontSize: '12px',
  fontWeight: 500,
};

const tdStyle: CSSProperties = {
  padding: '12px',
  borderTop: '1px solid rgba(55,65,81,0.3)',
};

const btnBase: CSSProperties = {
  padding: '10px 20px',
  borderRadius: '8px',
  color: 'white',
  fontWeight: 500,
  border: 'none',
  cursor: 'pointer',
  transition: 'background 0.15s',
};

const btnBlueStyle: CSSProperties = { ...btnBase, background: palette.blue };
const btnGreenStyle: CSSProperties = { ...btnBase, background: palette.green };

const btnSmallStyle: CSSProperties = {
  padding: '6px 12px',
  borderRadius: '6px',
  color: 'white',
  fontWeight: 500,
  fontSize: '13px',
  border: 'none',
  cursor: 'pointer',
  transition: 'background 0.15s',
};

export { btnBlueStyle, btnGreenStyle, btnSmallStyle, cardStyle, inputStyle, tableCardStyle, tdStyle, thStyle };
