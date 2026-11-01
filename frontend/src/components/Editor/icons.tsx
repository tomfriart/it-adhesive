/** Editor toolbar icons — 16px stroke icons matching the BookStack toolbar look. */
type P = { className?: string };

const S = ({ children, className }: P & { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
);

export const IcUndo = (p: P) => <S {...p}><path d="M6 4L3 7l3 3" /><path d="M3 7h6a3.5 3.5 0 010 7H7" /></S>;
export const IcRedo = (p: P) => <S {...p}><path d="M10 4l3 3-3 3" /><path d="M13 7H7a3.5 3.5 0 000 7h2" /></S>;

export const IcBold = (p: P) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" className={p.className} aria-hidden>
    <path d="M4.2 2.5h4a2.6 2.6 0 011.9 4.4 2.9 2.9 0 01-1.7 5.1H4.2zm1.6 1.3v2.7h2.2a1.35 1.35 0 000-2.7zm0 4v3.2h2.6a1.6 1.6 0 000-3.2z" />
  </svg>
);
export const IcItalic = (p: P) => <S {...p}><path d="M10.5 2.5H6.8" /><path d="M9.2 13.5H5.5" /><path d="M9.5 2.5l-3 11" /></S>;
export const IcUnderline = (p: P) => <S {...p}><path d="M5 2.5v5a3 3 0 006 0v-5" /><path d="M3.5 13.5h9" /></S>;
export const IcStrike = (p: P) => <S {...p}><path d="M3 8h10" /><path d="M10.7 4.6c-.5-1-1.6-1.6-2.9-1.6-1.7 0-2.9.9-2.9 2.2 0 .8.5 1.4 1.3 1.8" /><path d="M5.3 11.4c.5 1 1.6 1.6 2.9 1.6 1.7 0 2.9-.9 2.9-2.2 0-.5-.2-1-.5-1.3" /></S>;
export const IcSuper = (p: P) => <S {...p}><path d="M9.5 7.5l3-4.5h-3" /><path d="M3 13.5l5-7 5 7H3z" /></S>;
export const IcSub = (p: P) => <S {...p}><path d="M9.5 2.5l3 4.5h-3" /><path d="M3 6.5l5 7 5-7H3z" /></S>;

export const IcAlignLeft = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M2.5 6.5h7" /><path d="M2.5 9.5h11" /><path d="M2.5 12.5h7" /></S>;
export const IcAlignCenter = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M4.5 6.5h7" /><path d="M2.5 9.5h11" /><path d="M4.5 12.5h7" /></S>;
export const IcAlignRight = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M6.5 6.5h7" /><path d="M2.5 9.5h11" /><path d="M6.5 12.5h7" /></S>;
export const IcAlignJustify = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M2.5 6.5h11" /><path d="M2.5 9.5h11" /><path d="M2.5 12.5h11" /></S>;

export const IcListBullet = (p: P) => <S {...p}><path d="M6 4h7.5" /><path d="M6 8h7.5" /><path d="M6 12h7.5" /><circle cx="3" cy="4" r="1" fill="currentColor" stroke="none" /><circle cx="3" cy="8" r="1" fill="currentColor" stroke="none" /><circle cx="3" cy="12" r="1" fill="currentColor" stroke="none" /></S>;
export const IcListNumber = (p: P) => <S {...p}><path d="M6.5 4h7" /><path d="M6.5 8h7" /><path d="M6.5 12h7" /><path d="M2.2 2.8L3.5 2v4" /><path d="M2.2 7.2h2.2L2.2 10h2.4" /><path d="M2.2 11.6c0-.6.5-1 1.1-1 .6 0 1 .4 1 1 0 .7-1 1.3-2.1 1.9h2.3" /></S>;
export const IcListTask = (p: P) => <S {...p}><rect x="2" y="3" width="4" height="4" rx="1" /><rect x="2" y="9" width="4" height="4" rx="1" /><path d="M8.5 5h5.5" /><path d="M8.5 11h5.5" /></S>;
export const IcIndent = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M8 6.5h5.5" /><path d="M8 9.5h5.5" /><path d="M2.5 12.5h11" /><path d="M2.5 5.5l2.5 2-2.5 2" /></S>;
export const IcOutdent = (p: P) => <S {...p}><path d="M2.5 3.5h11" /><path d="M8 6.5h5.5" /><path d="M8 9.5h5.5" /><path d="M2.5 12.5h11" /><path d="M5.5 5.5L3 7.5l2.5 2" /></S>;

export const IcQuote = (p: P) => <S {...p}><path d="M6.5 4.5C4.8 5.4 3.5 7 3.5 9a2.5 2.5 0 005 0c0-1-.5-1.8-1.2-2.3" /><path d="M13 4.5c-1.7.9-3 2.5-3 4.5a2.5 2.5 0 005 0c0-1-.5-1.8-1.2-2.3" /></S>;
export const IcCallout = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M5 6.5h6" /><path d="M5 9.5h4" /></S>;
export const IcCode = (p: P) => <S {...p}><path d="M5.5 5L2.5 8l3 3" /><path d="M10.5 5l3 3-3 3" /></S>;
export const IcCodeBlock = (p: P) => <S {...p}><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M6 6.5L4.5 8 6 9.5" /><path d="M10 6.5L11.5 8 10 9.5" /></S>;
export const IcClearFormat = (p: P) => <S {...p}><path d="M5.5 2.5h7" /><path d="M9.5 2.5l-2.5 8" /><path d="M5 6.5h7" /><path d="M2 13.5l4.5-4.5" /><path d="M2 9l4.5 4.5" /></S>;

export const IcLink = (p: P) => <S {...p}><path d="M6.7 9.3a2.7 2.7 0 003.9 0l2.4-2.4a2.75 2.75 0 00-3.9-3.9L7.8 4.3" /><path d="M9.3 6.7a2.7 2.7 0 00-3.9 0L3 9.1a2.75 2.75 0 003.9 3.9l1.2-1.2" /></S>;
export const IcImage = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="5.7" cy="6.2" r="1.1" /><path d="M3.5 12l3.2-3.2 2 2 1.8-1.8 2.5 2.5" /></S>;
export const IcTable = (p: P) => <S {...p}><rect x="2" y="3" width="12" height="10" rx="1" /><path d="M2 6.5h12" /><path d="M2 10h12" /><path d="M6 3v10" /><path d="M10 3v10" /></S>;
export const IcMedia = (p: P) => <S {...p}><rect x="2" y="3.5" width="12" height="9" rx="1.5" /><path d="M7 6.5l3 1.5-3 1.5z" fill="currentColor" stroke="none" /></S>;
export const IcHr = (p: P) => <S {...p}><path d="M2.5 4.5h11" /><path d="M2.5 11.5h11" /><path d="M2.5 8h11" strokeWidth="2" /></S>;

export const IcSource = (p: P) => <S {...p}><path d="M9 2.5H4.5A1.5 1.5 0 003 4v8a1.5 1.5 0 001.5 1.5h7A1.5 1.5 0 0013 12V7" /><path d="M7 8l2.5-2.5 1.5 1.5-2.5 2.5z" /><path d="M11 5.5L13.5 8" /></S>;
export const IcFullscreen = (p: P) => <S {...p}><path d="M2.5 6V3.5a1 1 0 011-1H6" /><path d="M10 2.5h2.5a1 1 0 011 1V6" /><path d="M13.5 10v2.5a1 1 0 01-1 1H10" /><path d="M6 13.5H3.5a1 1 0 01-1-1V10" /></S>;
export const IcExitFullscreen = (p: P) => <S {...p}><path d="M6 2.5V6H2.5" /><path d="M13.5 6H10V2.5" /><path d="M10 13.5V10h3.5" /><path d="M2.5 10H6v3.5" /></S>;

export const IcHighlight = (p: P) => <S {...p}><path d="M9.5 2.5l4 4-5.5 5.5H4.5v-3.5z" /><path d="M3 13.5h10" /></S>;

export const IcText = (p: P) => <S {...p}><path d="M8 3v10" /><path d="M5.5 3h5" /><path d="M4.5 13h7" /></S>;
export const IcHeading = (p: P) => <S {...p}><path d="M4 3v10" /><path d="M11 3v10" /><path d="M4 8h7" /></S>;
