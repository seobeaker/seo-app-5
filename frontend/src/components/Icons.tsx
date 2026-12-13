import type { CSSProperties, ReactNode } from "react";

const I = ({ children, cls = "i", style }: { children: ReactNode; cls?: string; style?: CSSProperties }) => (
  <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" style={style}>{children}</svg>
);

export const Flask = () => (
  <svg className="i" style={{ width: 28, height: 28 }} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 3h6M10 3v6.5L4.6 19a1.4 1.4 0 0 0 1.2 2h12.4a1.4 1.4 0 0 0 1.2-2L14 9.5V3" /><path d="M7.5 15h9" />
  </svg>
);
export const Bot = () => <I><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4M9.5 13h.01M14.5 13h.01M9.5 16.5h5M3 12v3M21 12v3" /></I>;
export const Moon = () => <I cls="i sm"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" /></I>;
export const Sun = () => <I><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></I>;
export const Play = () => <I cls="i sm"><path d="M7 4v16l13-8z" /></I>;
export const Check = () => <I cls="i sm" style={{ width: 12, height: 12, strokeWidth: 3 }}><path d="m5 12 5 5 9-10" /></I>;
export const Ban = () => <I><circle cx="12" cy="12" r="9" /><path d="m5.6 5.6 12.8 12.8" /></I>;
export const Clock = () => <I><circle cx="12" cy="13" r="8" /><path d="M12 9v4l2.5 2M9 2h6" /></I>;
export const Warn = ({ style }: { style?: CSSProperties }) => (
  <I style={style}><path d="M12 9v4M12 17h.01M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></I>
);
export const Plus = ({ style }: { style?: CSSProperties }) => <I style={style}><path d="M12 3v18M3 12h18" /></I>;
export const Info = ({ style }: { style?: CSSProperties }) => <I style={style}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></I>;
export const History = ({ sm }: { sm?: boolean }) => <I cls={sm ? "i sm" : "i"}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></I>;
export const Star = ({ on }: { on?: boolean }) => (
  <svg className="i sm" viewBox="0 0 24 24" aria-hidden="true" style={on ? { fill: "currentColor" } : undefined}>
    <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
  </svg>
);
