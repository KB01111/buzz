import type { SVGProps, ReactNode } from "react";
export type IconName =
  | "buzz"
  | "chat"
  | "inbox"
  | "tasks"
  | "agents"
  | "plug"
  | "plus"
  | "arrow"
  | "back"
  | "send"
  | "sun"
  | "moon"
  | "refresh"
  | "info"
  | "check"
  | "chevron"
  | "link"
  | "cancel"
  | "handoff";
const paths: Record<IconName, ReactNode> = {
  buzz: (
    <>
      <path d="M12 6.5 17 9v6l-5 2.5L7 15V9l5-2.5Z" />
      <path d="M7 10 3.5 6.5 2 10l5 3M17 10l3.5-3.5L22 10l-5 3M12 6.5V3M10 19l2 2 2-2" />
    </>
  ),
  chat: (
    <path d="M5 5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H10l-5 3v-3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
  ),
  inbox: (
    <>
      <path d="M4 5h16l2 10v4H2v-4L4 5Z" />
      <path d="M2 14h6l2 3h4l2-3h6" />
    </>
  ),
  tasks: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="m8 11 2.5 2.5L16 8m-8 9h8" />
    </>
  ),
  agents: (
    <>
      <rect x="4" y="7" width="16" height="13" rx="3" />
      <path d="M12 3v4M2 12v4m20-4v4M9 12v2m6-2v2m-5 3h4" />
    </>
  ),
  plug: (
    <>
      <path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="M8 17 17 8M7 8h10v10" />,
  back: <path d="m15 6-6 6 6 6" />,
  send: <path d="m12 19 0-14M5 12l7-7 7 7" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2" />
    </>
  ),
  moon: <path d="M19 16a8.6 8.6 0 0 1-11-11 9 9 0 1 0 11 11Z" />,
  refresh: (
    <>
      <path d="M20 6v5h-5M4 18v-5h5" />
      <path d="M5 9a7.5 7.5 0 0 1 13-3l2 5M4 13l2 5a7.5 7.5 0 0 0 13-3" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5m0-8h.01" />
    </>
  ),
  check: <path d="m5 12 4 4 10-10" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  link: (
    <>
      <path d="M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2m3 5a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2" />
    </>
  ),
  cancel: <path d="m6 6 12 12M6 18 18 6" />,
  handoff: (
    <>
      <path d="M4 7h15l-4-4m4 4-4 4M20 17H5l4-4m-4 4 4 4" />
    </>
  ),
};
export function Icon({
  name,
  size = 17,
  ...props
}: SVGProps<SVGSVGElement> & { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {paths[name]}
    </svg>
  );
}
