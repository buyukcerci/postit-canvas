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

export const PhotoIcon = () => (
  <Icon>
    <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
    <circle cx="8.5" cy="9.5" r="1.6" />
    <path d="M4 17l5-4.5 3 2.5 4-4 4.5 4.5" />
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

export const BoldIcon = () => (
  <Icon>
    <path d="M7.5 5h5.2a3.4 3.4 0 0 1 0 6.8H7.5zM7.5 11.8h6a3.6 3.6 0 0 1 0 7.2h-6z" strokeWidth="2.4" />
  </Icon>
);

export const ItalicIcon = () => (
  <Icon>
    <path d="M10.5 5H17M7 19h6.5M14 5l-4 14" />
  </Icon>
);

export const StrikeIcon = () => (
  <Icon>
    <path d="M4 12h16M16.5 8c-.4-1.9-2-3-4.4-3-2.6 0-4.4 1.3-4.4 3.3 0 1.8 1.3 2.8 4.3 3.7M7.2 15.8c.4 2 2.2 3.2 4.8 3.2 2.8 0 4.7-1.4 4.7-3.6 0-1.4-.7-2.5-2.2-3.4" />
  </Icon>
);

export const HeadingIcon = () => (
  <Icon>
    <path d="M6.5 5v14M17.5 5v14M6.5 12h11" />
  </Icon>
);

export const ListIcon = () => (
  <Icon>
    <path d="M10 6.5h10M10 12h10M10 17.5h10" />
    <path d="M5 6.5v.1M5 12v.1M5 17.5v.1" strokeWidth="2.8" />
  </Icon>
);

export const ChecklistIcon = () => (
  <Icon>
    <path d="M13 7h7M13 17h7" />
    <path d="M4 7l1.8 1.8L9.5 5" />
    <rect x="4.2" y="14.2" width="5.3" height="5.3" rx="1" />
  </Icon>
);

export const DownIcon = () => (
  <Icon>
    <path d="M5 9l7 7 7-7" />
  </Icon>
);

export const CheckIcon = () => (
  <Icon>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </Icon>
);
