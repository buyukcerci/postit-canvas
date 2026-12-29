import type { ReactNode } from "react";

/** Line icons on a grid of 24 x 24 that take the colour of the text around them. */
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden>
      {children}
    </svg>
  );
}

export const FitIcon = () => (
  <Icon>
    <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />
    <rect x="8.5" y="8.5" width="7" height="7" rx="1" />
  </Icon>
);

export const SunIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.5M12 19v2.5M2.5 12h2.5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8" />
  </Icon>
);

export const MoonIcon = () => (
  <Icon>
    <path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2z" />
  </Icon>
);

/** A ring with eight teeth. */
export const GearIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="2.8" />
    <circle cx="12" cy="12" r="6.4" />
    {[0, 45, 90, 135, 180, 225, 270, 315].map((angle) => (
      <path key={angle} d="M12 5.2V3.2" strokeWidth="2.2" transform={`rotate(${angle} 12 12)`} />
    ))}
  </Icon>
);

export const HelpIcon = () => (
  <Icon>
    <path d="M8.5 9a3.5 3.5 0 1 1 5.3 3c-1.1.7-1.8 1.3-1.8 2.7" />
    <path d="M12 18.8v.1" strokeWidth="2.4" />
  </Icon>
);
