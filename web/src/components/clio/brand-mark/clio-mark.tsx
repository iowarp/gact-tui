import { ph, t } from '@lingui/core/macro';
import { useLayoutEffect, useRef } from 'react';
import geometry from './geometry.json';
import './clio-mark.css';

export function ClioLogo({
  className,
  size,
  label,
  working = false,
}: {
  className?: string;
  size?: number;
  label?: string;
  working?: boolean;
}) {
  const name = working ? (label ? t`${ph({ label })} is working` : t`Working now`) : label;
  const mark = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = mark.current;
    if (!node) return;
    // Sample only at turn end. A matrix interpolates back along the shortest arc.
    if (!working && node.dataset.phase === 'working') {
      for (const ring of node.querySelectorAll('svg:not(:last-child)')) {
        const transform = getComputedStyle(ring).transform;
        if (transform !== 'none') {
          ring.animate([{ transform }, { transform: 'none' }], { duration: 240, easing: 'ease-out' });
        }
      }
    }
    node.dataset.phase = working ? 'working' : 'rest';
  }, [working]);

  return (
    <span
      ref={mark}
      className={['clio-mark', className].filter(Boolean).join(' ')}
      style={size !== undefined ? { width: size, height: size } : undefined}
      {...(name ? { role: 'img', 'aria-label': name } : { 'aria-hidden': true })}
    >
      {geometry.full.map((ring, index) => (
        <svg
          key={ring.d}
          className="clio-mark__ring"
          viewBox="0 0 48 48"
          fill="none"
          stroke="currentColor"
          aria-hidden="true"
        >
          <path
            d={ring.d}
            strokeWidth={ring.width}
            fill={ring.width ? 'none' : 'currentColor'}
            fillRule="evenodd"
          />
          <path d={geometry.small[index].d} strokeWidth={geometry.small[index].width} />
        </svg>
      ))}
    </span>
  );
}
