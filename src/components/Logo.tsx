import type { CSSProperties } from 'react';

const PIXEL_ROWS = [
  '....111..',
  '..1132211',
  '.11322221',
  '113222221',
  '112222311',
  '.1222231.',
  '..122211.',
  '...1321..',
  '....11...',
];

const PIXEL_COLORS: Record<string, string> = {
  '1': '#c2441a',
  '2': '#f2712c',
  '3': '#ffcb4a',
};

export function LogoMark({ size = 38 }: { size?: number }) {
  const cell = 3.3;
  const offset = (44 - 9 * cell) / 2;
  const pixels = PIXEL_ROWS.flatMap((row, rowIndex) =>
    row
      .split('')
      .map((char, columnIndex) =>
        char === '.' ? null : (
          <rect
            key={`${rowIndex}-${columnIndex}`}
            x={offset + columnIndex * cell}
            y={offset + rowIndex * cell}
            width={cell + 0.2}
            height={cell + 0.2}
            fill={PIXEL_COLORS[char]}
          />
        ),
      ),
  );

  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 44 44"
      aria-hidden="true"
    >
      <rect
        x="2.5"
        y="2.5"
        width="39"
        height="39"
        rx="11"
        fill="var(--logo-back)"
        stroke="var(--logo-border)"
        strokeWidth="3"
      />
      {pixels}
    </svg>
  );
}

export function PixelLeaf({
  cell = 8,
  variant = 'warm',
  className = '',
}: {
  cell?: number;
  variant?: 'warm' | 'forest';
  className?: string;
}) {
  return (
    <span
      className={`pixel-leaf pixel-leaf-${variant} ${className}`.trim()}
      style={{ '--cell': `${cell}px` } as CSSProperties}
      aria-hidden="true"
    >
      {PIXEL_ROWS.flatMap((row, rowIndex) =>
        row
          .split('')
          .map((char, columnIndex) => (
            <i
              key={`${rowIndex}-${columnIndex}`}
              className={char === '.' ? 'px-empty' : `px-${char}`}
            />
          )),
      )}
    </span>
  );
}
