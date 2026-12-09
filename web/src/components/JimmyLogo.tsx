import { useId } from 'react';

interface JimmyLogoProps {
  size?: number;
  animate?: boolean;
  className?: string;
}

export function JimmyLogo({ size = 24, animate = false, className = '' }: JimmyLogoProps) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`${animate ? 'animate-jimmy-sparkle' : ''} ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="50%" stopColor="#9B72CB" />
          <stop offset="100%" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <path
        d="M14 2C14.95 9.25 18.75 13.05 26 14C18.75 14.95 14.95 18.75 14 26C13.05 18.75 9.25 14.95 2 14C9.25 13.05 13.05 9.25 14 2Z"
        fill={`url(#${gradId})`}
      />
    </svg>
  );
}
