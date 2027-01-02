/* eslint-disable react-refresh/only-export-components -- Lab icon set module exports only icon components. */
import type { ReactNode } from "react";

interface IconProps {
  readonly size?: number;
  readonly className?: string;
  readonly "aria-hidden"?: boolean | "true" | "false";
}

function IconBase({
  size = 24,
  className,
  children,
}: IconProps & { readonly children: ReactNode }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function createIcon(children: ReactNode) {
  return function LabIcon(props: IconProps) {
    return <IconBase {...props}>{children}</IconBase>;
  };
}

const circle = <circle cx="12" cy="12" r="9" />;

export const AlertTriangle = createIcon(
  <>
    <path d="M10.3 3.9 2 17.9A2 2 0 0 0 3.7 21h16.6a2 2 0 0 0 1.7-3.1L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </>,
);
export const ArrowLeft = createIcon(
  <>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </>,
);
export const BarChart3 = createIcon(
  <>
    <path d="M4 20V10" />
    <path d="M10 20V4" />
    <path d="M16 20v-7" />
    <path d="M22 20H2" />
  </>,
);
export const BookOpen = createIcon(
  <>
    <path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H11v17H4.5A2.5 2.5 0 0 0 2 22Z" />
    <path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H13v17h6.5a2.5 2.5 0 0 1 2.5 2Z" />
  </>,
);
export const Brain = createIcon(
  <>
    <path d="M9.5 4A3 3 0 0 0 6 6.7 3.2 3.2 0 0 0 4 12a3.2 3.2 0 0 0 2 5.2A3.1 3.1 0 0 0 9.5 20c1.4 0 2.5-.8 2.5-2V6c0-1.2-1.1-2-2.5-2Z" />
    <path d="M14.5 4A3 3 0 0 1 18 6.7 3.2 3.2 0 0 1 20 12a3.2 3.2 0 0 1-2 5.2 3.1 3.1 0 0 1-3.5 2.8c-1.4 0-2.5-.8-2.5-2V6c0-1.2 1.1-2 2.5-2Z" />
  </>,
);
export const AtSign = createIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8" />
  </>,
);
export const ExternalLink = createIcon(
  <>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </>,
);
export const Globe = createIcon(
  <>
    {circle}
    <path d="M2 12h20" />
    <path d="M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9Z" />
  </>,
);
export const Check = createIcon(<path d="M20 6 9 17l-5-5" />);
export const CheckCircle2 = createIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m8.5 12.5 2.5 2.5 4.5-5" />
  </>,
);
export const Clock3 = createIcon(
  <>
    {circle}
    <path d="M12 7v5l3 2" />
  </>,
);
export const Moon = createIcon(
  <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
);
export const Sun = createIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4" />
  </>,
);
export const Type = createIcon(
  <>
    <path d="M4 7V4h16v3" />
    <path d="M9 20h6M12 4v16" />
  </>,
);
export const Layers3 = createIcon(
  <>
    <path d="m12.8 2.2a2 2 0 0 0-1.6 0L2.6 6.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0l8.6-3.9a1 1 0 0 0 0-1.8Z" />
    <path d="m2 12.6 9.2 4.2a2 2 0 0 0 1.6 0L22 12.6" />
    <path d="m2 17.1 9.2 4.2a2 2 0 0 0 1.6 0L22 17.1" />
  </>,
);
export const SlidersHorizontal = createIcon(
  <>
    <path d="M4 6h7M15 6h5M4 12h2M10 12h10M4 18h10M18 18h2" />
    <circle cx="13" cy="6" r="2" />
    <circle cx="8" cy="12" r="2" />
    <circle cx="16" cy="18" r="2" />
  </>,
);
export const ChevronDown = createIcon(<path d="m6 9 6 6 6-6" />);
export const ChevronRight = createIcon(<path d="m9 6 6 6-6 6" />);
export const Cloud = createIcon(
  <path d="M17.5 19H7a5 5 0 0 1-.8-9.9A6.5 6.5 0 0 1 19 10.5a4.3 4.3 0 0 1-1.5 8.5Z" />,
);
export const CloudUpload = createIcon(
  <>
    <path d="M17.5 17H7a4.5 4.5 0 0 1-.7-8.9A6 6 0 0 1 18 9.5a4 4 0 0 1-.5 7.5Z" />
    <path d="M12 12v7" />
    <path d="m9 15 3-3 3 3" />
  </>,
);
export const Copy = createIcon(
  <>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </>,
);
export const Cpu = createIcon(
  <>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9" y="9" width="6" height="6" rx="1" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </>,
);
export const Download = createIcon(
  <>
    <path d="M12 3v12" />
    <path d="m7 10 5 5 5-5" />
    <path d="M5 21h14" />
  </>,
);
export const FileJson = createIcon(
  <>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6" />
    <path d="M9 13c-1 0-1 1-1 1s0 1 1 1M15 13c1 0 1 1 1 1s0 1-1 1M11 17h2" />
  </>,
);
export const FileText = createIcon(
  <>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
    <path d="M14 2v6h6M8 13h8M8 17h6" />
  </>,
);
export const FolderOpen = createIcon(
  <>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3Z" />
    <path d="M3 10h18l-2 9a2 2 0 0 1-2 1.6H7A2 2 0 0 1 5 19Z" />
  </>,
);
export const History = createIcon(
  <>
    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
    <path d="M3 3v5h5" />
    <path d="M12 7v5l3 2" />
  </>,
);
export const FlaskConical = createIcon(
  <>
    <path d="M9 3h6M10 3v6.5L4.7 18.8A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.8-2.2L14 9.5V3" />
    <path d="M7.5 15h9" />
  </>,
);
export const Info = createIcon(
  <>
    {circle}
    <path d="M12 11v5M12 8h.01" />
  </>,
);
export const Eye = createIcon(
  <>
    <path d="M2.1 12.3a1 1 0 0 1 0-.6C3.6 8 7.5 5 12 5s8.4 3 9.9 6.7a1 1 0 0 1 0 .6C20.4 16 16.5 19 12 19s-8.4-3-9.9-6.7Z" />
    <circle cx="12" cy="12" r="3" />
  </>,
);
export const EyeOff = createIcon(
  <>
    <path d="M10.7 5.1A10.9 10.9 0 0 1 12 5c4.5 0 8.4 3 9.9 6.7a1 1 0 0 1 0 .6 13.2 13.2 0 0 1-1.9 3.2" />
    <path d="M14.1 14.1a3 3 0 1 1-4.2-4.2" />
    <path d="M9.9 4.2A10.7 10.7 0 0 0 2.1 11.7a1 1 0 0 0 0 .6 13 13 0 0 0 3 4.4" />
    <path d="m2 2 20 20" />
  </>,
);
export const Lock = createIcon(
  <>
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
  </>,
);
export const Unlock = createIcon(
  <>
    <rect x="3" y="11" width="18" height="11" rx="2" />
    <path d="M7 11V7a5 5 0 0 1 9.9-1" />
  </>,
);
export const KeyRound = createIcon(
  <>
    <circle cx="7.5" cy="15.5" r="4.5" />
    <path d="m10.8 12.2 8.7-8.7M16 7l3 3M19 4l1.5 1.5" />
  </>,
);
export const Library = createIcon(
  <>
    <path d="M4 3v18M8 3v18M12 3v18" />
    <path d="m16 4 4 17" />
  </>,
);
export const Loader2 = createIcon(<path d="M21 12a9 9 0 1 1-6.2-8.6" />);
export const MessageSquare = createIcon(
  <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />,
);
export const Play = createIcon(<path d="m6 3 15 9-15 9Z" />);
export const PlugZap = createIcon(
  <>
    <path d="M13 2 4 14h7l-1 8 9-12h-7Z" />
  </>,
);
export const RefreshCw = createIcon(
  <>
    <path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" />
    <path d="M3 21v-5h5" />
    <path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" />
    <path d="M21 3v5h-5" />
  </>,
);
export const Search = createIcon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-4-4" />
  </>,
);
export const Settings = createIcon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </>,
);
export const ShieldCheck = createIcon(
  <>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />
    <path d="m9 12 2 2 4-4" />
  </>,
);
export const Sparkles = createIcon(
  <>
    <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z" />
    <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8Z" />
  </>,
);
export const Square = createIcon(
  <rect x="4" y="4" width="16" height="16" rx="2" />,
);
export const Table2 = createIcon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M3 15h18M9 4v16" />
  </>,
);
export const Trash2 = createIcon(
  <>
    <path d="M3 6h18M8 6V4h8v2M19 6l-1 15H6L5 6" />
    <path d="M10 11v6M14 11v6" />
  </>,
);
export const Upload = createIcon(
  <>
    <path d="M12 16V4" />
    <path d="m7 9 5-5 5 5" />
    <path d="M5 20h14" />
  </>,
);
export const UserRound = createIcon(
  <>
    <circle cx="12" cy="8" r="4" />
    <path d="M4 21a8 8 0 0 1 16 0" />
  </>,
);
export const Users = createIcon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2 21a7 7 0 0 1 14 0" />
    <path d="M16 5.5a3.5 3.5 0 0 1 0 6.5M18 21a6 6 0 0 0-3-5.2" />
  </>,
);
export const X = createIcon(
  <>
    <path d="m6 6 12 12M18 6 6 18" />
  </>,
);
export const XCircle = createIcon(
  <>
    {circle}
    <path d="m9 9 6 6M15 9l-6 6" />
  </>,
);
export const Network = createIcon(
  <>
    <rect x="9" y="2" width="6" height="6" rx="1" />
    <rect x="2" y="16" width="6" height="6" rx="1" />
    <rect x="16" y="16" width="6" height="6" rx="1" />
    <path d="M12 8v3" />
    <path d="M5 16v-1a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1" />
  </>,
);
export const Waypoints = createIcon(
  <>
    <circle cx="12" cy="4.5" r="2.2" />
    <circle cx="4.5" cy="19.5" r="2.2" />
    <circle cx="19.5" cy="19.5" r="2.2" />
    <path d="M10.5 6.2 5.7 17.5" />
    <path d="m13.5 6.2 4.8 11.3" />
    <path d="M6.7 19.5h10.6" />
  </>,
);
export const Route = createIcon(
  <>
    <circle cx="6" cy="19" r="2.5" />
    <path d="M8.5 19h8a3 3 0 0 0 0-6h-9a3 3 0 0 1 0-6H15" />
    <circle cx="17.5" cy="5" r="2.5" />
  </>,
);
export const Activity = createIcon(
  <path d="M22 12h-4l-3 8L9 4l-3 8H2" />,
);
export const Flame = createIcon(
  <>
    <path d="M12 22c4 0 7-2.7 7-6.5 0-2.6-1.4-4.7-3.3-6.2-.8 1.1-1.8 1.7-2.7 1.9.3-2.5-.6-5.2-3-7.2.2 2.8-1.6 4.5-3 6.5A7.4 7.4 0 0 0 5 15.5C5 19.3 8 22 12 22Z" />
    <path d="M12 18.5c1.7 0 3-1.1 3-2.7 0-1.5-1-2.5-3-4.3-2 1.8-3 2.8-3 4.3 0 1.6 1.3 2.7 3 2.7Z" />
  </>,
);
export const Clock = createIcon(
  <>
    {circle}
    <path d="M12 7v5l3.5 2" />
  </>,
);
export const Maximize = createIcon(
  <>
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
    <path d="M3 16v3a2 2 0 0 0 2 2h3" />
    <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
  </>,
);
export const Minimize = createIcon(
  <>
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
    <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
  </>,
);
