import { useEffect, useRef, useState } from "react";
import { ACCENTS, MODES, useTheme } from "../lib/theme";

export function ThemeControls({ className = "" }: { className?: string }) {
  const { mode, accent, setMode, setAccent } = useTheme();

  return (
    <div className={className}>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Mode</div>
      <div className="mb-3 flex gap-1">
        {MODES.map((m) => (
          <button
            key={m.id}
            onClick={() => setMode(m.id)}
            className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
              mode === m.id
                ? "bg-primary-600 text-white"
                : "bg-surface-muted text-ink-muted hover:bg-surface-hover hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">Accent</div>
      <div className="grid grid-cols-6 gap-1.5">
        {ACCENTS.map((a) => (
          <button
            key={a.id}
            title={a.label}
            onClick={() => setAccent(a.id)}
            className={`h-6 w-6 rounded-full transition-transform hover:scale-110 ${
              accent === a.id ? "ring-2 ring-offset-2 ring-offset-surface" : ""
            }`}
            style={{ backgroundColor: a.swatch, "--tw-ring-color": a.swatch } as React.CSSProperties}
          >
            {accent === a.id && (
              <svg className="mx-auto h-3 w-3 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                <path d="M5 13l4 4L19 7" />
              </svg>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ThemeMenu() {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={() => setOpen((o) => !o)}
        title="Theme"
        className="rounded-md p-1.5 text-ink-muted hover:bg-surface-hover hover:text-ink"
      >
        {/* palette icon */}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="13.5" cy="6.5" r="0.5" fill="currentColor" />
          <circle cx="17.5" cy="10.5" r="0.5" fill="currentColor" />
          <circle cx="8.5" cy="7.5" r="0.5" fill="currentColor" />
          <circle cx="6.5" cy="12.5" r="0.5" fill="currentColor" />
          <path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-52 rounded-lg border border-surface-border bg-surface p-3 shadow-popover">
          <ThemeControls />
        </div>
      )}
    </div>
  );
}
