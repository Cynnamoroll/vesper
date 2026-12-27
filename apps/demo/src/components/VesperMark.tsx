import type { SVGProps } from 'react';

export interface VesperMarkProps extends Omit<SVGProps<SVGSVGElement>, 'width' | 'height'> {
  readonly size?: number;
}

/**
 * Monochrome 4-point celestial evening-star emblem for Vesper.
 * Crisp at 16px, 20px, and 32px with a faceted hollow aperture and diagonal orbital rails.
 */
export function VesperMark({ size = 18, ...props }: VesperMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      {/* Subtle diagonal orbital aperture arcs broken cleanly by the four cardinal rays */}
      <path
        d="M15.4 5.1 A7.8 7.8 0 0 1 18.9 8.6 M18.9 15.4 A7.8 7.8 0 0 1 15.4 18.9 M8.6 18.9 A7.8 7.8 0 0 1 5.1 15.4 M5.1 8.6 A7.8 7.8 0 0 1 8.6 5.1"
        stroke="#ffffff"
        strokeOpacity="0.34"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
      {/* Sharp 4-point Vesper evening star with hollow diamond core */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 1.5L14.35 9.65L22.5 12L14.35 14.35L12 22.5L9.65 14.35L1.5 12L9.65 9.65L12 1.5ZM12 9.1L14.9 12L12 14.9L9.1 12L12 9.1Z"
        fill="#ffffff"
      />
    </svg>
  );
}
