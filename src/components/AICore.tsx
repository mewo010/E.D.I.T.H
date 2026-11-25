import { useMemo } from 'react';
import type { CoreState } from '@shared/types';

const STATE_META: Record<CoreState, { label: string; hint: string; color: string; ring: string }> = {
  idle: { label: 'STANDBY', hint: 'Core idle — awaiting input', color: '#00C8FF', ring: 'rgba(0,200,255,0.35)' },
  listening: { label: 'LISTENING', hint: 'Microphone active', color: '#00E5FF', ring: 'rgba(0,229,255,0.6)' },
  thinking: { label: 'PROCESSING', hint: 'Reasoning in progress', color: '#087BFF', ring: 'rgba(8,123,255,0.55)' },
  speaking: { label: 'SPEAKING', hint: 'Audio output active', color: '#22D98A', ring: 'rgba(34,217,138,0.5)' },
  error: { label: 'FAULT', hint: 'Attention required', color: '#FF5364', ring: 'rgba(255,83,100,0.5)' },
};

const TICKS = Array.from({ length: 72 }, (_, i) => i);
const WAVE = Array.from({ length: 28 }, (_, i) => i);

function waveHeight(index: number, state: CoreState): number {
  const base = Math.sin(index * 0.7) * 0.5 + 0.5;
  const second = Math.sin(index * 1.9 + 1.2) * 0.5 + 0.5;
  if (state === 'speaking') return 4 + (base * 0.6 + second * 0.4) * 22;
  if (state === 'listening') return 3 + base * 14;
  if (state === 'thinking') return 3 + second * 7;
  return 2 + base * 3;
}

export function AICore({
  state = 'idle',
  size = 340,
  compact = false,
  onClick,
}: {
  state?: CoreState;
  size?: number;
  compact?: boolean;
  onClick?: () => void;
}) {
  const meta = STATE_META[state];
  const ticks = useMemo(() => TICKS, []);
  const wave = useMemo(() => WAVE, []);
  const active = state !== 'idle';

  return (
    <div
      className="relative flex items-center justify-center"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`E.D.I.T.H. core — ${meta.label}: ${meta.hint}`}
    >
      {/* ambient bloom */}
      <div
        className="pointer-events-none absolute inset-0 rounded-full blur-3xl transition-opacity duration-700"
        style={{
          background: `radial-gradient(circle, ${meta.ring} 0%, transparent 62%)`,
          opacity: active ? 0.55 : 0.28,
        }}
      />

      <svg viewBox="0 0 400 400" width={size} height={size} className="relative">
        <defs>
          <radialGradient id="coreSphere" cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#E8F7FF" stopOpacity="0.95" />
            <stop offset="22%" stopColor={meta.color} stopOpacity="0.55" />
            <stop offset="62%" stopColor={meta.color} stopOpacity="0.12" />
            <stop offset="100%" stopColor="#030914" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="arcGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={meta.color} stopOpacity="0.95" />
            <stop offset="100%" stopColor="#087BFF" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        {/* outer tick ring */}
        <g>
          {ticks.map((i) => {
            const angle = (i / ticks.length) * Math.PI * 2 - Math.PI / 2;
            const long = i % 6 === 0;
            const r1 = 186;
            const r2 = long ? 174 : 179;
            return (
              <line
                key={i}
                x1={200 + Math.cos(angle) * r1}
                y1={200 + Math.sin(angle) * r1}
                x2={200 + Math.cos(angle) * r2}
                y2={200 + Math.sin(angle) * r2}
                stroke={meta.color}
                strokeWidth={long ? 1.4 : 0.7}
                opacity={long ? 0.55 : 0.22}
              />
            );
          })}
        </g>

        {/* outer dashed ring */}
        <circle
          cx="200"
          cy="200"
          r="162"
          fill="none"
          stroke={meta.ring}
          strokeWidth="1"
          strokeDasharray="2 8"
          className={state === 'thinking' ? 'animate-spin-slow' : 'animate-spin-rev'}
          style={{ transformOrigin: '200px 200px' }}
        />

        {/* segmented arc ring */}
        <g className="animate-spin-slow" style={{ transformOrigin: '200px 200px', animationDuration: state === 'thinking' ? '7s' : '22s' }}>
          <circle cx="200" cy="200" r="142" fill="none" stroke="url(#arcGrad)" strokeWidth="2.5" strokeDasharray="120 42 26 42" strokeLinecap="round" />
          <circle cx="200" cy="200" r="142" fill="none" stroke={meta.color} strokeWidth="1" strokeDasharray="3 15" opacity="0.35" />
        </g>

        {/* inner counter-rotating arc */}
        <g className="animate-spin-rev" style={{ transformOrigin: '200px 200px', animationDuration: state === 'listening' ? '4s' : '16s' }}>
          <circle
            cx="200"
            cy="200"
            r="118"
            fill="none"
            stroke={meta.color}
            strokeWidth="1.5"
            strokeDasharray="60 240"
            strokeLinecap="round"
            opacity="0.8"
          />
        </g>

        {/* orbital nodes */}
        <g className="animate-spin-slow" style={{ transformOrigin: '200px 200px', animationDuration: '12s' }}>
          {[0, 120, 240].map((deg) => {
            const angle = ((deg - 90) * Math.PI) / 180;
            return (
              <circle
                key={deg}
                cx={200 + Math.cos(angle) * 142}
                cy={200 + Math.sin(angle) * 142}
                r="3.2"
                fill={meta.color}
                opacity="0.95"
              />
            );
          })}
        </g>

        {/* sphere */}
        <circle cx="200" cy="200" r="104" fill="url(#coreSphere)" />
        <circle
          cx="200"
          cy="200"
          r="92"
          fill="none"
          stroke={meta.color}
          strokeWidth="0.8"
          opacity={active ? 0.7 : 0.4}
          className={active ? 'animate-pulseglow' : ''}
        />
        <circle cx="200" cy="200" r="72" fill="none" stroke={meta.color} strokeWidth="0.6" opacity="0.3" strokeDasharray="1 6" />

        {/* waveform */}
        <g>
          {wave.map((i) => {
            const height = waveHeight(i, state);
            const x = 200 - (wave.length * 4.6) / 2 + i * 4.6;
            return (
              <rect
                key={i}
                x={x}
                y={200 - height / 2}
                width="1.8"
                height={height}
                rx="0.9"
                fill={meta.color}
                opacity={state === 'idle' ? 0.35 : 0.8}
              >
                {state !== 'idle' && (
                  <animate
                    attributeName="height"
                    values={`${height};${Math.max(2, height * 0.35)};${height}`}
                    dur={`${0.9 + (i % 7) * 0.13}s`}
                    repeatCount="indefinite"
                  />
                )}
                {state !== 'idle' && (
                  <animate
                    attributeName="y"
                    values={`${200 - height / 2};${200 - Math.max(2, height * 0.35) / 2};${200 - height / 2}`}
                    dur={`${0.9 + (i % 7) * 0.13}s`}
                    repeatCount="indefinite"
                  />
                )}
              </rect>
            );
          })}
        </g>

        {/* center */}
        <circle cx="200" cy="200" r="5" fill="#E8F7FF" />
        <circle cx="200" cy="200" r="10" fill="none" stroke={meta.color} strokeWidth="0.8" opacity="0.6" />
      </svg>

      {!compact && (
        <div className="pointer-events-none absolute inset-x-0 bottom-1 flex flex-col items-center gap-1">
          <span
            className="font-tech text-[11px] font-semibold uppercase tracking-[0.42em]"
            style={{ color: meta.color, textShadow: `0 0 18px ${meta.ring}` }}
          >
            {meta.label}
          </span>
          <span className="text-[10.5px] tracking-wide text-muted/80">{meta.hint}</span>
        </div>
      )}

      {onClick && (
        <button
          type="button"
          onClick={onClick}
          className="absolute inset-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan/60"
          aria-label="Focus the command input"
        />
      )}
    </div>
  );
}
