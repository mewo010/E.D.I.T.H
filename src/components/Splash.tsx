import { useEffect, useRef, useState } from 'react';
import { AICore } from './AICore';

const BOOT_LINES = [
  'initialising core lattice',
  'mounting encrypted memory store',
  'linking language engine',
  'calibrating voice module',
  'systems nominal',
];

/** Full-screen boot animation shown before the shell mounts. */
export function Splash({ onDone }: { onDone: () => void }) {
  const [progress, setProgress] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const finished = useRef(false);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
        document.documentElement.classList.contains('reduce-motion'));
    const duration = reduced ? 900 : 2600;
    const started = Date.now();

    const timer = setInterval(() => {
      const pct = Math.min(100, Math.round(((Date.now() - started) / duration) * 100));
      setProgress(pct);
      if (pct >= 100) {
        clearInterval(timer);
        setLeaving(true);
        setTimeout(
          () => {
            if (finished.current) return;
            finished.current = true;
            onDone();
          },
          reduced ? 60 : 480,
        );
      }
    }, 60);

    return () => clearInterval(timer);
  }, [onDone]);

  const skip = () => {
    if (finished.current) return;
    finished.current = true;
    onDone();
  };

  const stepIndex = Math.min(BOOT_LINES.length - 1, Math.floor((progress / 100) * BOOT_LINES.length));

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center gap-8 bg-void px-6 transition-opacity duration-500 ${
        leaving ? 'opacity-0' : 'opacity-100'
      }`}
      role="status"
      aria-live="polite"
      aria-label="E.D.I.T.H. is starting"
    >
      <div className="pointer-events-none absolute inset-0 bg-radial-hud" aria-hidden />

      <div className="relative flex flex-col items-center gap-6">
        <AICore state="thinking" size={230} compact />
        <div className="text-center">
          <h1 className="glow-text font-tech text-3xl font-semibold tracking-[0.32em] text-ink">E.D.I.T.H.</h1>
          <p className="mt-2 font-tech text-[10px] uppercase tracking-[0.34em] text-cyan/70">
            Even Dead, I&apos;m The Hero
          </p>
        </div>
      </div>

      <div className="relative w-full max-w-sm">
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-blue to-cyan transition-all duration-150"
            style={{ width: `${progress}%` }}
          />
        </div>
        <div className="mt-3 flex items-center justify-between font-mono text-[10.5px] text-muted/80">
          <span className="truncate">
            <span className="text-cyan">›</span> {BOOT_LINES[stepIndex]}
          </span>
          <span className="tabular-nums">{progress}%</span>
        </div>
      </div>

      <button
        type="button"
        onClick={skip}
        className="absolute bottom-6 font-tech text-[10px] uppercase tracking-[0.3em] text-muted/50 transition hover:text-cyan"
      >
        Skip intro
      </button>
    </div>
  );
}
