import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bug,
  Code2,
  Copy,
  Download,
  FileCode2,
  GitBranch,
  History,
  Play,
  SearchCode,
  Settings2,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { Markdown } from '../components/Markdown';
import { Chip, Panel, Spinner } from '../components/ui';
import { useApp } from '../context/AppContext';
import { streamDeveloper } from '../lib/api';
import { copyText, downloadFile } from '../lib/format';

const MODES = [
  { id: 'generate', label: 'Generate', icon: Sparkles, hint: 'Write new code from a specification.' },
  { id: 'explain', label: 'Explain', icon: SearchCode, hint: 'Walk through what code does.' },
  { id: 'debug', label: 'Debug', icon: Bug, hint: 'Find root cause and the minimal fix.' },
  { id: 'review', label: 'Review', icon: Code2, hint: 'Correctness, security and performance.' },
  { id: 'architecture', label: 'Architecture', icon: GitBranch, hint: 'Design components and trade-offs.' },
] as const;

const LANGUAGES = [
  'typescript',
  'javascript',
  'python',
  'rust',
  'go',
  'java',
  'csharp',
  'cpp',
  'sql',
  'html',
  'css',
  'bash',
  'yaml',
  'json',
];

interface Run {
  id: string;
  mode: string;
  language: string;
  prompt: string;
  code: string;
  output: string;
  at: string;
}

export default function Developer() {
  const { status, toast, speak } = useApp();
  const navigate = useNavigate();
  const [mode, setMode] = useState<(typeof MODES)[number]['id']>('generate');
  const [language, setLanguage] = useState('typescript');
  const [prompt, setPrompt] = useState('');
  const [code, setCode] = useState('');
  const [output, setOutput] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [activeRun, setActiveRun] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const outputRef = useRef<HTMLDivElement>(null);

  const aiReady = status?.ai.configured ?? false;

  useEffect(() => {
    if (outputRef.current && running) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [output, running]);

  const run = async () => {
    if (!prompt.trim()) {
      toast('Describe what you need first.', 'error');
      return;
    }
    if (!aiReady) {
      toast('Gemini is not configured. Add a key in Settings → AI.', 'error');
      navigate('/settings?section=ai');
      return;
    }
    setRunning(true);
    setError(null);
    setOutput('');
    setActiveRun(null);
    const controller = new AbortController();
    abortRef.current = controller;
    let text = '';

    try {
      await streamDeveloper(
        { mode, language, code: code.trim() || undefined, prompt: prompt.trim() },
        {
          onText: (delta) => {
            text += delta;
            setOutput((current) => current + delta);
          },
          onDone: () => {
            setRunning(false);
            const entry: Run = {
              id: crypto.randomUUID(),
              mode,
              language,
              prompt: prompt.trim(),
              code,
              output: text,
              at: new Date().toISOString(),
            };
            setRuns((current) => [entry, ...current].slice(0, 20));
            setActiveRun(entry.id);
          },
          onError: (err) => {
            setRunning(false);
            setError(err.message);
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError((err as Error).message);
      setRunning(false);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    setRunning(false);
    toast('Generation stopped', 'info');
  };

  const extractCode = (): { code: string; language: string } | null => {
    const match = /```([\w-]+)?\n([\s\S]*?)```/.exec(output);
    if (!match) return null;
    return { language: match[1] ?? language, code: match[2] };
  };

  const copyOutput = async () => {
    if (await copyText(output)) toast('Response copied', 'success');
  };

  const downloadOutput = () => {
    downloadFile(`edith-${mode}-${Date.now()}.md`, output, 'text/markdown');
  };

  const downloadCode = () => {
    const block = extractCode();
    if (!block) {
      toast('No fenced code block found in the response.', 'error');
      return;
    }
    const ext: Record<string, string> = { typescript: 'ts', javascript: 'js', python: 'py', rust: 'rs', bash: 'sh', csharp: 'cs', cpp: 'cpp' };
    downloadFile(`edith-${language}.${ext[block.language] ?? 'txt'}`, block.code);
  };

  const activeMode = MODES.find((m) => m.id === mode) ?? MODES[0];

  return (
    <div className="grid gap-4 p-4 sm:p-5 xl:grid-cols-[300px_minmax(0,1fr)]">
      {/* Controls */}
      <div className="space-y-3">
        <Panel title="Assist Mode">
          <div className="space-y-1 p-2">
            {MODES.map((item) => {
              const Icon = item.icon;
              const active = mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={`flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition ${
                    active ? 'border-cyan/35 bg-cyan/[0.08]' : 'border-transparent hover:bg-white/[0.03]'
                  }`}
                >
                  <Icon size={14} className={`mt-0.5 shrink-0 ${active ? 'text-cyan' : 'text-muted'}`} />
                  <div className="min-w-0">
                    <p className={`text-[12.5px] ${active ? 'text-ink' : 'text-ink/80'}`}>{item.label}</p>
                    <p className="text-[10.5px] leading-snug text-muted/70">{item.hint}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </Panel>

        <Panel title="Workspace">
          <div className="space-y-2.5 p-3">
            <label className="block">
              <span className="hud-label">Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)} className="field mt-1">
                {LANGUAGES.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="hud-label">Source code (optional)</span>
              <textarea
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="Paste code here for explain, debug or review."
                className="field mt-1 min-h-[140px] resize-y font-mono text-[11.5px] leading-relaxed"
                spellCheck={false}
              />
              <span className="mt-1 block text-[10px] text-muted/60">{code.length.toLocaleString()} / 20,000 chars</span>
            </label>
            <div className="flex gap-1.5">
              <button type="button" className="btn-primary flex-1" onClick={() => void run()} disabled={running || !prompt.trim()}>
                {running ? <Spinner className="h-4 w-4" /> : <Play size={14} />} {running ? 'Working' : 'Run assist'}
              </button>
              {running && (
                <button type="button" className="btn-danger px-2.5" onClick={stop} aria-label="Stop generation">
                  <Square size={14} />
                </button>
              )}
            </div>
            <p className="text-[10px] leading-snug text-muted/60">
              Generated code is never executed. Copy it out or download it and run it in your own sandbox.
            </p>
          </div>
        </Panel>

        <Panel
          title="Session History"
          action={
            runs.length > 0 ? (
              <button type="button" className="text-[10px] text-muted hover:text-neg" onClick={() => { setRuns([]); setActiveRun(null); setOutput(''); }}>
                clear
              </button>
            ) : undefined
          }
        >
          <div className="p-2">
            {runs.length === 0 ? (
              <p className="px-1 py-2 text-[11px] text-muted/60">Completed runs appear here for this session.</p>
            ) : (
              <ul className="space-y-1">
                {runs.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveRun(item.id);
                        setOutput(item.output);
                        setMode(item.mode as typeof mode);
                        setLanguage(item.language);
                        setPrompt(item.prompt);
                      }}
                      className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition ${
                        activeRun === item.id ? 'bg-cyan/[0.08]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <History size={12} className="mt-0.5 shrink-0 text-cyan/60" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11.5px] text-ink/80">{item.prompt}</p>
                        <p className="font-mono text-[9px] uppercase tracking-wide text-muted/50">
                          {item.mode} · {item.language}
                        </p>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      </div>

      {/* Output */}
      <div className="flex min-h-[600px] flex-col gap-3">
        <Panel className="p-0">
          <div className="flex items-end gap-2 p-3">
            <div className="flex-1">
              <label className="hud-label" htmlFor="dev-prompt">
                {activeMode.label} request
              </label>
              <textarea
                id="dev-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    void run();
                  }
                }}
                rows={3}
                placeholder={
                  mode === 'generate'
                    ? 'Describe the module, function or component to build…'
                    : mode === 'explain'
                      ? 'What should be explained about the pasted code?'
                      : mode === 'debug'
                        ? 'Describe the symptom and any error output…'
                        : mode === 'review'
                          ? 'Any specific concerns to focus the review on?'
                          : 'Describe the system or feature to design…'
                }
                className="field mt-1 resize-y"
              />
            </div>
            <div className="hidden items-center gap-1 pb-2 sm:flex">
              <Chip>{language}</Chip>
              <Chip tone="muted">ctrl+enter</Chip>
            </div>
          </div>
        </Panel>

        {error && (
          <div className="rounded-lg border border-neg/30 bg-neg/10 px-3 py-2 text-[12px] text-ink">
            {error}
            <button type="button" className="ml-2 underline text-cyan" onClick={() => navigate('/settings?section=ai')}>
              Check AI settings
            </button>
          </div>
        )}

        <Panel
          title={
            <span className="flex items-center gap-2">
              <FileCode2 size={12} /> Output
            </span>
          }
          action={
            <div className="flex items-center gap-0.5">
              <button type="button" className="btn-icon h-6 w-6" onClick={() => void copyOutput()} disabled={!output} aria-label="Copy output">
                <Copy size={12} />
              </button>
              <button type="button" className="btn-icon h-6 w-6" onClick={downloadOutput} disabled={!output} aria-label="Download response">
                <Download size={12} />
              </button>
              <button type="button" className="btn-icon h-6 w-6" onClick={downloadCode} disabled={!output} aria-label="Download code block">
                <FileCode2 size={12} />
              </button>
              {output && (
                <button type="button" className="btn-icon h-6 w-6" onClick={() => speak(output)} aria-label="Read output aloud">
                  <Settings2 size={12} />
                </button>
              )}
            </div>
          }
        >
          <div ref={outputRef} className="max-h-[60vh] min-h-[320px] overflow-y-auto px-4 py-3.5">
            {output ? (
              <>
                <Markdown content={output} className={running ? 'streaming-caret' : ''} />
                {running && (
                  <div className="mt-3 flex items-center gap-2 text-[11px] text-muted">
                    <Spinner className="h-3.5 w-3.5" /> generating…
                  </div>
                )}
              </>
            ) : running ? (
              <div className="flex h-[280px] flex-col items-center justify-center gap-3 text-muted">
                <Spinner className="h-5 w-5 text-cyan" />
                <p className="font-tech text-[11px] uppercase tracking-[0.24em]">Analyzing request</p>
              </div>
            ) : (
              <div className="flex h-[280px] flex-col items-center justify-center gap-2 text-center">
                <Code2 size={30} className="text-cyan/40" />
                <p className="font-tech text-[13px] text-ink/80">Workspace idle</p>
                <p className="max-w-sm text-[11.5px] leading-relaxed text-muted/70">
                  Choose a mode, describe the task, and E.D.I.T.H. will generate, explain, debug or review code. Nothing
                  is executed on the server.
                </p>
                {!aiReady && (
                  <button type="button" className="btn-ghost mt-1 py-1.5 text-[11.5px]" onClick={() => navigate('/settings?section=ai')}>
                    <Settings2 size={13} /> Configure Gemini
                  </button>
                )}
              </div>
            )}
          </div>
        </Panel>

        {runs.length > 0 && output && (
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              className="btn-ghost py-1.5 text-[11.5px]"
              onClick={() => {
                setOutput('');
                setActiveRun(null);
              }}
            >
              <Trash2 size={13} /> Clear output
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
