import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { Conversation, CoreState, Message, ToolCallRecord } from '@shared/types';
import {
  AlertTriangle,
  ArrowDown,
  Brain,
  Calculator,
  Check,
  ChevronLeft,
  Copy,
  ExternalLink,
  Globe,
  ListTodo,
  Loader2,
  Menu,
  MessageSquarePlus,
  Mic,
  Pencil,
  Phone,
  PhoneOff,
  Pin,
  RefreshCw,
  Search,
  Send,
  Settings2,
  Square,
  StickyNote,
  Volume2,
  VolumeX,
  Waves,
  Wrench,
  X,
} from 'lucide-react';
import { AICore } from '../components/AICore';
import { Markdown } from '../components/Markdown';
import { Chip, ConfirmButton, Modal, Spinner, StatusDot } from '../components/ui';
import { useApp } from '../context/AppContext';
import { useSpeechRecognition } from '../hooks/useSpeech';
import { api, confirmTool, streamChat, streamRegenerate } from '../lib/api';
import { copyText, formatTime, relativeTime } from '../lib/format';
import {
  registerVoiceCommandHandler,
  reportVoicePhase,
  takePendingVoiceCommand,
  type VoiceCommand,
} from '../lib/voiceBus';

// Recognition errors that will not fix themselves on a retry.
const FATAL_VOICE_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture']);
const MAX_LIVE_RESTARTS = 6;

const SUGGESTIONS = [
  { icon: <ListTodo size={14} />, text: 'Summarise my open tasks and tell me what to prioritise.' },
  { icon: <Brain size={14} />, text: 'What do you remember about my preferences?' },
  { icon: <Calculator size={14} />, text: 'Calculate compound interest on 12,500 at 6.5% for 8 years.' },
  { icon: <Globe size={14} />, text: 'Research the latest Groq model capabilities and cite sources.' },
];

function toolIcon(name: string) {
  if (name.includes('task')) return <ListTodo size={11} />;
  if (name.includes('note')) return <StickyNote size={11} />;
  if (name.includes('memory')) return <Brain size={11} />;
  if (name === 'calculator') return <Calculator size={11} />;
  if (name.includes('web')) return <Globe size={11} />;
  return <Wrench size={11} />;
}

function ToolActivity({ calls }: { calls: ToolCallRecord[] }) {
  if (!calls.length) return null;
  return (
    <div className="mt-2 space-y-1">
      {calls.map((call, index) => (
        <div
          key={`${call.name}-${index}`}
          className={`rounded-md border px-2 py-1.5 text-[10.5px] ${
            call.ok ? 'border-cyan/15 bg-cyan/[0.04]' : 'border-warn/25 bg-warn/[0.07]'
          }`}
        >
          <div className="flex items-center gap-1.5">
            <span className={call.ok ? 'text-cyan' : 'text-warn'}>{toolIcon(call.name)}</span>
            <span className="font-tech uppercase tracking-wider text-ink/70">{call.name.replace(/_/g, ' ')}</span>
            <span className={`ml-auto ${call.ok ? 'text-pos' : 'text-warn'}`}>{call.ok ? 'ok' : 'failed'}</span>
          </div>
          <p className="mt-0.5 leading-snug text-muted">{call.summary}</p>
          {call.sources && call.sources.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5">
              {call.sources.slice(0, 4).map((source) => (
                <a
                  key={source.url}
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex max-w-[220px] items-center gap-0.5 truncate text-[10px] text-cyan/80 hover:underline"
                >
                  <ExternalLink size={9} /> {source.title}
                </a>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function Chat() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { prefs, status, updatePrefs, toast, refreshStatus, speak, stopSpeaking, voice, recognitionSupported } = useApp();

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [optimisticUser, setOptimisticUser] = useState<string | null>(null);
  const [liveTools, setLiveTools] = useState<ToolCallRecord[]>([]);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    id: string;
    tool: string;
    args: Record<string, unknown>;
    description: string;
  } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showJump, setShowJump] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const streamingRef = useRef(false);
  const activeIdRef = useRef<string | null>(conversationId ?? null);
  const stickRef = useRef(true);
  const handledPrompt = useRef<string | null>(null);
  const textAccumulator = useRef('');

  // Live voice conversation: listen, answer out loud, listen again.
  const [liveMode, setLiveMode] = useState(false);
  const liveRef = useRef(false);
  liveRef.current = liveMode;
  const liveRestartsRef = useRef(0);
  const lastVoiceErrorRef = useRef<string | null>(null);
  const recognitionRef = useRef<{ start: () => void; stop: () => void } | null>(null);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const pttRef = useRef(false);
  const [pttActive, setPttActive] = useState(false);

  const aiReady = status?.ai.configured ?? false;
  const activeConversation = conversations.find((c) => c.id === conversationId) ?? null;

  activeIdRef.current = conversationId ?? null;

  const loadConversations = useCallback(async () => {
    try {
      const result = await api.conversations();
      setConversations(result.conversations);
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  }, [toast]);

  const loadMessages = useCallback(async (id: string) => {
    setLoadingMessages(true);
    try {
      const result = await api.messages(id);
      setMessages(result.messages);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setLoadingMessages(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    // Never wipe an in-flight generation: the URL changes when the server
    // creates the conversation for the first message.
    if (streamingRef.current) return;
    setMessages([]);
    setStreamText('');
    setError(null);
    setLiveTools([]);
    setOptimisticUser(null);
    if (conversationId) void loadMessages(conversationId);
  }, [conversationId, loadMessages]);

  useEffect(() => {
    if (stickRef.current) bottomRef.current?.scrollIntoView({ behavior: streaming ? 'auto' : 'smooth', block: 'end' });
  }, [messages, streamText, optimisticUser, streaming]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickRef.current = distance < 120;
    setShowJump(distance > 260);
  };

  /** Reopen the microphone once the reply has been spoken (or was silent). */
  const resumeLiveListening = (delay = 350) => {
    window.setTimeout(() => {
      if (!liveRef.current || streamingRef.current) return;
      if (lastVoiceErrorRef.current && FATAL_VOICE_ERRORS.has(lastVoiceErrorRef.current)) {
        liveRef.current = false;
        setLiveMode(false);
        toast('Live voice stopped: the browser blocked the microphone or speech service.', 'error');
        return;
      }
      if (voiceRef.current.speaking) return;
      if (liveRestartsRef.current >= MAX_LIVE_RESTARTS) {
        liveRef.current = false;
        setLiveMode(false);
        toast('Live voice paused — nothing was heard. Tap the phone button to resume.', 'info');
        return;
      }
      liveRestartsRef.current += 1;
      recognitionRef.current?.start();
    }, delay);
  };

  const recognition = useSpeechRecognition({
    lang: prefs?.voice.language ?? 'en-US',
    continuous: liveMode,
    onFinal: (text) => {
      if (liveRef.current) {
        lastVoiceErrorRef.current = null;
        liveRestartsRef.current = 0;
        recognitionRef.current?.stop();
        if (streamingRef.current) return;
        setDraft('');
        void sendMessage(text);
        return;
      }
      if (pttRef.current) {
        pttRef.current = false;
        setPttActive(false);
        if (prefs?.voice.autoSubmitTranscript) {
          setDraft('');
          void sendMessage(text);
        } else {
          setDraft((current) => (current ? `${current} ${text}` : text));
        }
        return;
      }
      setDraft((current) => (current ? `${current} ${text}` : text));
    },
    // Barge-in: speech detected while E.D.I.T.H. is speaking stops the voice
    // immediately, so a follow-up command never has to wait for playback.
    onInterim: (text) => {
      if (!prefs?.voice.interruptOnSpeech) return;
      if (text.trim().length >= 2 && voiceRef.current.speaking) stopSpeaking();
    },
    onError: (code) => {
      lastVoiceErrorRef.current = code;
    },
    onEnd: () => {
      if (pttRef.current) {
        pttRef.current = false;
        setPttActive(false);
      }
      if (liveRef.current) resumeLiveListening();
    },
  });

  recognitionRef.current = { start: recognition.start, stop: recognition.stop };

  // Publish the visible conversation phase for the header / AICore indicator.
  useEffect(() => {
    if (recognition.listening) reportVoicePhase('listening');
    else if (streaming) reportVoicePhase(liveTools.length ? 'executing' : 'processing');
    else if (voice.speaking) reportVoicePhase('speaking');
    else reportVoicePhase('idle');
  }, [liveTools.length, recognition.listening, streaming, voice.speaking]);

  /** Wake word / push-to-talk commands arrive from the activation layer. */
  const runVoiceCommand = useCallback(
    (command: VoiceCommand) => {
      if (command.type === 'ptt-start') {
        if (!recognitionSupported) {
          toast('Push-to-talk needs speech recognition. Use Chrome or Edge.', 'error');
          return;
        }
        pttRef.current = true;
        setPttActive(true);
        // Interrupt first: playback stops and any reply still streaming is aborted.
        if (voiceRef.current.speaking) stopSpeaking();
        if (streamingRef.current) abortRef.current?.abort();
        lastVoiceErrorRef.current = null;
        liveRestartsRef.current = 0;
        recognition.start();
        return;
      }
      if (command.type === 'ptt-end') {
        recognition.stop();
        return;
      }
      if (command.type === 'wake') {
        if (!aiReady) {
          toast('Wake word heard, but Groq is not configured. Add a key in Settings → AI.', 'error');
          return;
        }
        if (voiceRef.current.speaking) stopSpeaking();
        if (liveRef.current) {
          recognition.start();
          return;
        }
        lastVoiceErrorRef.current = null;
        liveRestartsRef.current = 0;
        liveRef.current = true;
        setLiveMode(true);
      }
    },
    [aiReady, recognition, recognitionSupported, stopSpeaking, toast],
  );

  useEffect(
    () =>
      registerVoiceCommandHandler((command) => {
        runVoiceCommand(command);
        return true;
      }),
    [runVoiceCommand],
  );

  // A command that arrived while another page was open is replayed here.
  useEffect(() => {
    const pending = takePendingVoiceCommand();
    if (pending) runVoiceCommand(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opening the microphone from an effect guarantees the hook has re-rendered
  // with `continuous` set for live mode before start() reads it.
  useEffect(() => {
    if (!liveMode) return;
    recognitionRef.current?.start();
  }, [liveMode]);

  const coreState: CoreState = recognition.listening
    ? 'listening'
    : streaming
      ? 'thinking'
      : voice.speaking
        ? 'speaking'
        : error
          ? 'error'
          : 'idle';

  const finishStream = useCallback(
    async (convId: string, spokenText?: string) => {
      streamingRef.current = false;
      setStreaming(false);
      setStreamText('');
      setOptimisticUser(null);
      setLiveTools([]);
      textAccumulator.current = '';
      if (convId) {
        await loadMessages(convId);
        void loadConversations();
      }
      void refreshStatus();
      if (spokenText && (prefs?.voice.autoSpeak || liveRef.current)) {
        // Hands-free: listen again as soon as the reply has been spoken.
        setTimeout(
          () =>
            speak(spokenText, () => {
              if (liveRef.current) {
                resumeLiveListening(0);
              } else if (prefs?.voice.handsFree) {
                // Hands-free mode keeps the loop going even for typed turns.
                liveRef.current = true;
                setLiveMode(true);
                resumeLiveListening(0);
              }
            }),
          150,
        );
      } else if (liveRef.current) {
        resumeLiveListening();
      }
    },
    [loadConversations, loadMessages, prefs?.voice.autoSpeak, prefs?.voice.handsFree, refreshStatus, speak],
  );

  const sendMessage = useCallback(
    async (text: string, options: { conversationId?: string; regenerateMessageId?: string; messageId?: string } = {}) => {
      if (streaming) return;
      const body = text.trim();
      if (!options.regenerateMessageId && !body) return;
      if (!aiReady) {
        setError({ code: 'ai_not_configured', message: 'Groq is not configured. Add your API key in Settings → AI.' });
        return;
      }

      if (liveRef.current) recognitionRef.current?.stop();
      // Typing a new message interrupts any reply still being spoken.
      stopSpeaking();
      setError(null);
      streamingRef.current = true;
      setStreaming(true);
      setStreamText('');
      setLiveTools([]);
      textAccumulator.current = '';
      stickRef.current = true;
      if (options.messageId) {
        setMessages((current) => current.filter((m) => m.id !== options.messageId));
      } else {
        setOptimisticUser(body);
      }

      const controller = new AbortController();
      abortRef.current = controller;
      let convId = options.conversationId ?? activeIdRef.current ?? '';
      let failedBeforeMessage = false;

      const handlers = {
        onMeta: (meta: { conversationId: string; truncated?: boolean }) => {
          convId = meta.conversationId;
          activeIdRef.current = convId;
          if (conversationId !== convId) navigate(`/chat/${convId}`, { replace: true });
        },
        onText: (delta: string) => {
          textAccumulator.current += delta;
          setStreamText((current) => current + delta);
        },
        onToolStart: (name: string, args: Record<string, unknown>) => {
          setLiveTools((current) => [...current, { name, args, ok: true, summary: 'Running…' }]);
        },
        onToolResult: (record: ToolCallRecord) => {
          setLiveTools((current) => {
            const index = current.findIndex((t) => t.name === record.name && t.summary === 'Running…');
            if (index >= 0) {
              const next = [...current];
              next[index] = record;
              return next;
            }
            return [...current, record];
          });
        },
        onConfirm: (request: { id: string; tool: string; args: Record<string, unknown>; description: string }) => {
          setPendingConfirm(request);
        },
        onDone: async () => {
          await finishStream(convId, textAccumulator.current);
        },
        onError: (err: { code: string; message: string }) => {
          if (!convId || err.code === 'http_error' || err.code === 'ai_not_configured') failedBeforeMessage = true;
          if (liveRef.current) {
            liveRef.current = false;
            setLiveMode(false);
          }
          // A failed send must never look like a delivered message.
          toast(err.message, 'error');
          streamingRef.current = false;
          setError(err);
          setStreaming(false);
          setOptimisticUser(null);
          setStreamText('');
          setLiveTools([]);
          if (convId && !failedBeforeMessage) void loadMessages(convId);
        },
      };

      try {
        if (options.regenerateMessageId && convId) {
          await streamRegenerate(convId, options.regenerateMessageId, handlers, controller.signal);
        } else {
          await streamChat(
            {
              conversationId: options.conversationId ?? activeIdRef.current ?? undefined,
              message: body,
              voiceMode: !!prefs?.voice.autoSpeak || liveRef.current,
            },
            handlers,
            controller.signal,
          );
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          streamingRef.current = false;
          setError({ code: 'network', message: (err as Error).message });
          setStreaming(false);
        } else {
          streamingRef.current = false;
          const currentId = activeIdRef.current;
          if (currentId) {
            await finishStream(currentId);
          } else {
            setStreaming(false);
          }
          toast('Generation stopped', 'info');
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [aiReady, conversationId, finishStream, loadMessages, navigate, prefs?.voice.autoSpeak, stopSpeaking, streaming, toast],
  );

  // Handle ?prompt= from the dashboard and ?new=1
  useEffect(() => {
    const prompt = searchParams.get('prompt');
    if (prompt && handledPrompt.current !== prompt) {
      handledPrompt.current = prompt;
      setSearchParams({}, { replace: true });
      if (aiReady) void sendMessage(prompt, { conversationId: undefined });
      else setError({ code: 'ai_not_configured', message: 'Groq is not configured. Add your API key in Settings → AI.' });
    }
    if (searchParams.get('new') === '1') {
      setSearchParams({}, { replace: true });
      setMessages([]);
      navigate('/chat');
      setTimeout(() => textareaRef.current?.focus(), 50);
    }
  }, [aiReady, navigate, searchParams, sendMessage, setSearchParams]);

  const submit = () => {
    if (streaming) return;
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    void sendMessage(text);
  };

  const stopGeneration = () => {
    streamingRef.current = false;
    abortRef.current?.abort();
    setPendingConfirm(null);
  };

  const toggleLiveVoice = () => {
    if (liveMode) {
      liveRef.current = false;
      setLiveMode(false);
      recognition.cancel();
      stopSpeaking();
      return;
    }
    if (!recognitionSupported) {
      toast('Live voice needs speech recognition. Use Chrome or Edge.', 'error');
      return;
    }
    if (prefs && !prefs.voice.microphoneEnabled) {
      toast('The microphone is muted. Unmute it from the header or Settings → Voice.', 'error');
      return;
    }
    liveRestartsRef.current = 0;
    lastVoiceErrorRef.current = null;
    liveRef.current = true;
    setLiveMode(true);
    recognition.clearError();
    toast('Live voice on — speak normally and the reply is spoken back.', 'info');
  };

  const resolveConfirmation = async (approved: boolean) => {
    if (!pendingConfirm) return;
    const id = pendingConfirm.id;
    setPendingConfirm(null);
    try {
      await confirmTool(id, approved, approved ? undefined : 'User declined this action');
      if (!approved) toast('Action denied', 'info');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const handleRegenerate = (message: Message) => {
    if (!conversationId || streaming) return;
    void sendMessage('', {
      conversationId,
      regenerateMessageId: message.id,
      messageId: message.id,
    });
  };

  const newConversation = () => {
    if (streaming) return;
    setMessages([]);
    setDraft('');
    setError(null);
    navigate('/chat');
    setSidebarOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 60);
  };

  const rename = async (id: string) => {
    const title = editingTitle.trim();
    setEditingId(null);
    if (!title) return;
    try {
      await api.renameConversation(id, title);
      void loadConversations();
      toast('Conversation renamed', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const removeConversation = async (id: string) => {
    try {
      await api.deleteConversation(id);
      setConversations((current) => current.filter((c) => c.id !== id));
      if (conversationId === id) navigate('/chat');
      toast('Conversation deleted', 'success');
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const copyMessage = async (message: Message) => {
    if (await copyText(message.content)) {
      setCopiedId(message.id);
      setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const filteredConversations = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(query));
  }, [conversations, search]);

  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'assistant') return messages[i].id;
    return null;
  }, [messages]);

  return (
    <div className="flex h-[calc(100vh-57px)] min-h-0">
      {/* Conversation sidebar */}
      <aside
        className={`${
          sidebarCollapsed ? 'lg:w-0 lg:border-0' : 'lg:w-[268px] lg:border-r'
        } fixed inset-y-[57px] left-0 z-30 w-[282px] shrink-0 overflow-hidden border-cyan/10 bg-abyss/95 backdrop-blur-xl transition-all duration-200 lg:static lg:inset-auto lg:bg-abyss/40 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex h-full w-[268px] flex-col">
          <div className="flex items-center gap-2 border-b border-cyan/10 p-2.5">
            <button type="button" className="btn-primary flex-1 py-1.5 text-[12.5px]" onClick={newConversation}>
              <MessageSquarePlus size={14} /> New
            </button>
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              className="btn-icon hidden lg:inline-flex"
              aria-label="Collapse conversation list"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="btn-icon lg:hidden"
              aria-label="Close conversation list"
            >
              <X size={16} />
            </button>
          </div>
          <div className="px-2.5 py-2">
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted/60" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="field-sm pl-7"
              />
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
            {filteredConversations.length === 0 ? (
              <p className="px-3 py-6 text-center text-[11.5px] text-muted/60">
                {conversations.length ? 'No matching conversations.' : 'No conversations yet.'}
              </p>
            ) : (
              <ul className="space-y-0.5">
                {filteredConversations.map((conversation) => {
                  const active = conversation.id === conversationId;
                  return (
                    <li key={conversation.id}>
                      <div
                        className={`group flex items-center gap-1.5 rounded-lg px-2 py-2 transition ${
                          active ? 'bg-cyan/[0.1] shadow-[inset_0_0_0_1px_rgba(0,200,255,0.16)]' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        {editingId === conversation.id ? (
                          <input
                            autoFocus
                            value={editingTitle}
                            onChange={(event) => setEditingTitle(event.target.value)}
                            onBlur={() => void rename(conversation.id)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') void rename(conversation.id);
                              if (event.key === 'Escape') setEditingId(null);
                            }}
                            className="field-sm flex-1"
                            aria-label="Conversation title"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (streamingRef.current) abortRef.current?.abort();
                              navigate(`/chat/${conversation.id}`);
                              setSidebarOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className={`truncate text-[12.5px] ${active ? 'text-ink' : 'text-ink/80'}`}>
                              {conversation.pinned && <Pin size={10} className="mr-1 inline text-cyan" />}
                              {conversation.title}
                            </p>
                            <p className="mt-0.5 font-mono text-[9.5px] uppercase tracking-wide text-muted/50">
                              {relativeTime(conversation.updatedAt)} · {conversation.messageCount} msg
                            </p>
                          </button>
                        )}
                        <div className="flex shrink-0 items-center opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            className="btn-icon h-6 w-6"
                            onClick={() => {
                              setEditingId(conversation.id);
                              setEditingTitle(conversation.title);
                            }}
                            aria-label="Rename conversation"
                          >
                            <Pencil size={11} />
                          </button>
                          <ConfirmButton
                            onConfirm={() => void removeConversation(conversation.id)}
                            label="Delete conversation"
                            className="btn-icon h-6 w-6 hover:text-neg"
                          />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="border-t border-cyan/10 px-3 py-2">
            <button
              type="button"
              onClick={() => navigate('/settings?section=ai')}
              className="flex w-full items-center gap-2 text-left text-[10.5px] text-muted/70 hover:text-cyan"
            >
              <Settings2 size={11} /> {status?.ai.model ?? 'Configure model'}
            </button>
          </div>
        </div>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-20 bg-void/70 backdrop-blur-sm lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Main conversation column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-2 border-b border-cyan/10 px-3 py-2 sm:px-4">
          <button type="button" className="btn-icon lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open conversations">
            <Menu size={17} />
          </button>
          {sidebarCollapsed && (
            <button
              type="button"
              className="btn-icon hidden lg:inline-flex"
              onClick={() => setSidebarCollapsed(false)}
              aria-label="Show conversations"
            >
              <Menu size={17} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-ink">
              {activeConversation?.title ?? (messages.length || optimisticUser ? 'New conversation' : 'New conversation')}
            </p>
            <p className="flex items-center gap-1.5 font-mono text-[9.5px] uppercase tracking-wider text-muted/60">
              <StatusDot tone={aiReady ? 'ok' : 'warn'} pulse={aiReady} />
              {status?.ai.model ?? 'no model'} {streaming && '· generating'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void updatePrefs({ voice: { autoSpeak: !prefs?.voice.autoSpeak } })}
            className={`btn-icon ${prefs?.voice.autoSpeak ? 'text-cyan' : ''}`}
            aria-pressed={!!prefs?.voice.autoSpeak}
            title={prefs?.voice.autoSpeak ? 'Auto-speech enabled' : 'Auto-speech disabled'}
            aria-label="Toggle automatic speech"
          >
            <Waves size={16} />
          </button>
          {voice.speaking && (
            <button type="button" onClick={stopSpeaking} className="btn-icon text-pos" aria-label="Stop speaking">
              <VolumeX size={16} />
            </button>
          )}
        </header>

        <div ref={scrollRef} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5">
          {loadingMessages && messages.length === 0 ? (
            <div className="flex h-full items-center justify-center">
              <Spinner className="h-5 w-5 text-cyan/60" />
            </div>
          ) : messages.length === 0 && !optimisticUser && !streaming ? (
            <div className="flex h-full flex-col items-center justify-center gap-5 px-4 text-center">
              <AICore state={coreState} size={240} />
              <div>
                <p className="font-tech text-[15px] text-ink">Ready when you are.</p>
                <p className="mt-1 text-[12px] text-muted">
                  {aiReady ? 'Type a message, speak, or start with a prompt below.' : 'Configure Groq to begin a conversation.'}
                </p>
              </div>
              <div className="grid w-full max-w-2xl gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion.text}
                    type="button"
                    disabled={!aiReady}
                    onClick={() => void sendMessage(suggestion.text)}
                    className="flex items-start gap-2 rounded-lg border border-cyan/12 bg-panel/50 px-3 py-2.5 text-left text-[12px] leading-snug text-ink/80 transition hover:border-cyan/30 hover:bg-cyan/[0.06] disabled:opacity-50"
                  >
                    <span className="mt-0.5 shrink-0 text-cyan">{suggestion.icon}</span>
                    {suggestion.text}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="mx-auto flex max-w-3xl flex-col gap-4">
              {messages.map((message) => (
                <div key={message.id} className={`flex flex-col ${message.role === 'user' ? 'items-end' : 'items-start'}`}>
                  <div
                    className={`w-full max-w-full rounded-xl border px-3.5 py-2.5 sm:max-w-[92%] ${
                      message.role === 'user'
                        ? 'border-cyan/25 bg-cyan/[0.09]'
                        : 'border-cyan/10 bg-panel/60 backdrop-blur-sm'
                    }`}
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className="font-tech text-[9.5px] uppercase tracking-[0.18em] text-muted/70">
                        {message.role === 'user' ? prefs?.general.userName ?? 'Operator' : prefs?.general.assistantName ?? 'E.D.I.T.H.'}
                      </span>
                      <span className="ml-auto font-mono text-[9.5px] text-muted/45">{formatTime(message.createdAt)}</span>
                      {message.interrupted && <Chip tone="warn">interrupted</Chip>}
                    </div>
                    {message.role === 'assistant' ? (
                      <Markdown content={message.content} />
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink/90">{message.content}</p>
                    )}
                    {message.role === 'assistant' && <ToolActivity calls={message.toolCalls} />}
                    {message.error && (
                      <p className="mt-2 rounded border border-warn/25 bg-warn/[0.07] px-2 py-1 text-[10.5px] leading-snug text-warn/90">
                        {message.error}
                      </p>
                    )}
                    <div className="mt-1.5 flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => void copyMessage(message)}
                        className="btn-icon h-6 w-6"
                        aria-label="Copy message"
                      >
                        {copiedId === message.id ? <Check size={12} className="text-pos" /> : <Copy size={12} />}
                      </button>
                      {message.role === 'assistant' && voice.supported && (
                        <button
                          type="button"
                          onClick={() => speak(message.content)}
                          className="btn-icon h-6 w-6"
                          aria-label="Read aloud"
                        >
                          <Volume2 size={12} />
                        </button>
                      )}
                      {message.role === 'assistant' && message.id === lastAssistantId && !streaming && (
                        <button
                          type="button"
                          onClick={() => handleRegenerate(message)}
                          className="btn-icon h-6 w-6"
                          aria-label="Regenerate response"
                        >
                          <RefreshCw size={12} />
                        </button>
                      )}
                      {message.model && (
                        <span className="ml-auto font-mono text-[9px] text-muted/35">{message.model}</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}

              {optimisticUser && (
                <div className="flex flex-col items-end">
                  <div className="w-full max-w-[92%] rounded-xl border border-cyan/25 bg-cyan/[0.09] px-3.5 py-2.5">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="font-tech text-[9.5px] uppercase tracking-[0.18em] text-muted/70">
                        {prefs?.general.userName ?? 'Operator'}
                      </span>
                      <span className="ml-auto font-mono text-[9.5px] text-muted/45">{formatTime(new Date().toISOString())}</span>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink/90">{optimisticUser}</p>
                  </div>
                </div>
              )}

              {(streaming || streamText) && (
                <div className="flex flex-col items-start">
                  <div className="w-full max-w-[92%] rounded-xl border border-cyan/10 bg-panel/60 px-3.5 py-2.5 backdrop-blur-sm">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="font-tech text-[9.5px] uppercase tracking-[0.18em] text-muted/70">
                        {prefs?.general.assistantName ?? 'E.D.I.T.H.'}
                      </span>
                      {streaming && <Loader2 size={11} className="animate-spin text-cyan/70" />}
                    </div>
                    {streamText ? (
                      <div className="md">
                        <Markdown content={streamText} className="streaming-caret" />
                      </div>
                    ) : (
                      <p className="flex items-center gap-2 py-1 text-[12px] text-muted">
                        <span className="flex gap-1">
                          {[0, 1, 2].map((i) => (
                            <span
                              key={i}
                              className="h-1.5 w-1.5 animate-bounce rounded-full bg-cyan/70"
                              style={{ animationDelay: `${i * 0.15}s` }}
                            />
                          ))}
                        </span>
                        Processing…
                      </p>
                    )}
                    <ToolActivity calls={liveTools} />
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}

          {showJump && (
            <button
              type="button"
              onClick={() => {
                stickRef.current = true;
                bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="sticky bottom-2 left-1/2 z-10 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-cyan/30 bg-panel/95 text-cyan shadow-glow"
              aria-label="Jump to latest message"
            >
              <ArrowDown size={14} />
            </button>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-cyan/10 bg-void/60 px-3 py-2.5 backdrop-blur-md sm:px-5">
          {error && (
            <div className="mx-auto mb-2 flex max-w-3xl items-start gap-2 rounded-lg border border-neg/30 bg-neg/10 px-3 py-2 text-[12px] text-ink">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-neg" />
              <div className="min-w-0 flex-1">
                <p className="leading-snug">{error.message}</p>
                {error.code === 'ai_not_configured' && (
                  <button type="button" className="mt-1 underline text-cyan" onClick={() => navigate('/settings?section=ai')}>
                    Open AI configuration
                  </button>
                )}
              </div>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="text-muted hover:text-ink">
                <X size={14} />
              </button>
            </div>
          )}
          {recognition.error && <p className="mx-auto mb-1.5 max-w-3xl text-[11px] text-warn">{recognition.error}</p>}
          <div className="mx-auto max-w-3xl">
            <div className="panel p-2">
              <div className="flex items-end gap-2">
                <button
                  type="button"
                  disabled={!recognitionSupported || liveMode || (prefs ? !prefs.voice.microphoneEnabled : false)}
                  onClick={() => (recognition.listening ? recognition.stop() : recognition.start())}
                  className={`btn h-9 w-9 shrink-0 rounded-lg p-0 ${
                    recognition.listening
                      ? 'animate-pulse border border-cyan/60 bg-cyan/20 text-cyan'
                      : 'border border-cyan/15 bg-white/[0.02] text-muted hover:text-cyan'
                  }`}
                  data-ptt={pttActive}
                  aria-label={recognition.listening ? 'Stop listening' : 'Start voice input'}
                  title={recognitionSupported ? 'Voice input' : 'Speech recognition is not supported in this browser'}
                >
                  <Mic size={16} />
                </button>
                <button
                  type="button"
                  disabled={!recognitionSupported}
                  onClick={toggleLiveVoice}
                  className={`btn h-9 w-9 shrink-0 rounded-lg p-0 ${
                    liveMode
                      ? 'animate-pulse border border-pos/60 bg-pos/15 text-pos'
                      : 'border border-cyan/15 bg-white/[0.02] text-muted hover:text-cyan'
                  }`}
                  aria-pressed={liveMode}
                  aria-label={liveMode ? 'Stop live voice conversation' : 'Start live voice conversation'}
                  title={
                    recognitionSupported
                      ? liveMode
                        ? 'Live voice conversation on — tap to end'
                        : 'Live voice conversation: speak and the reply is spoken back'
                      : 'Live voice needs speech recognition (Chrome or Edge)'
                  }
                >
                  {liveMode ? <PhoneOff size={16} /> : <Phone size={16} />}
                </button>
                <textarea
                  ref={textareaRef}
                  value={recognition.interim ? `${draft} ${recognition.interim}`.trim() : draft}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      submit();
                    }
                  }}
                  rows={Math.min(6, Math.max(1, draft.split('\n').length))}
                  placeholder={aiReady ? 'Message E.D.I.T.H. — Shift+Enter for a new line' : 'Configure Groq in Settings to chat'}
                  className="max-h-40 flex-1 resize-none bg-transparent px-1 py-1.5 text-[13.5px] text-ink outline-none placeholder:text-muted/45"
                  aria-label="Message input"
                />
                {streaming ? (
                  <button type="button" onClick={stopGeneration} className="btn-danger h-9 w-9 shrink-0 rounded-lg p-0" aria-label="Stop generation">
                    <Square size={14} />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={submit}
                    disabled={!draft.trim()}
                    className="btn-primary h-9 w-9 shrink-0 rounded-lg p-0"
                    aria-label="Send message"
                  >
                    <Send size={15} />
                  </button>
                )}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 px-1 text-[9.5px] text-muted/50">
                <span className="flex items-center gap-2">
                  <span className="flex items-center gap-1">
                    <StatusDot tone={liveMode ? 'ok' : recognition.listening ? 'warn' : 'idle'} pulse={liveMode} />
                    {liveMode
                      ? recognition.listening
                        ? 'live · listening'
                        : 'live · thinking'
                      : recognition.listening
                        ? 'transcribing…'
                        : recognitionSupported
                          ? 'voice ready'
                          : 'voice unavailable'}
                  </span>
                  {prefs?.voice.autoSpeak && (
                    <span className="flex items-center gap-1 text-cyan/60">
                      <Volume2 size={10} /> auto-speech
                    </span>
                  )}
                </span>
                <span className="hidden sm:block">
                  {streaming
                    ? 'streaming response…'
                    : liveMode
                      ? 'just speak — replies are spoken'
                      : 'enter to send · shift+enter newline'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tool approval */}
      <Modal
        open={!!pendingConfirm}
        title="Action requires approval"
        onClose={() => void resolveConfirmation(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => void resolveConfirmation(false)}>
              Deny
            </button>
            <button type="button" className="btn-primary" onClick={() => void resolveConfirmation(true)}>
              <Check size={14} /> Approve
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[12.5px] leading-relaxed text-muted">
            {pendingConfirm?.description ?? 'E.D.I.T.H. is requesting permission to run a tool.'}
          </p>
          {pendingConfirm && (
            <>
              <div className="flex items-center gap-2">
                <Chip>{pendingConfirm.tool}</Chip>
                <span className="font-mono text-[10px] text-muted/60">requires confirmation</span>
              </div>
              <pre className="max-h-52 overflow-auto rounded-lg border border-cyan/15 bg-abyss/80 p-3 font-mono text-[11px] leading-relaxed text-ink/80">
                {JSON.stringify(pendingConfirm.args, null, 2)}
              </pre>
              <p className="text-[11px] leading-snug text-muted/70">
                Nothing is stored or changed until you approve. Denying lets the assistant continue without this action.
              </p>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
