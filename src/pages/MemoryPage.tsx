import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Memory, MemoryCategory } from '@shared/types';
import { Brain, Pencil, Pin, Plus, Search, ShieldAlert, Sparkles } from 'lucide-react';
import { ConfirmButton, Empty, Modal, Panel, SavedFlash, Spinner } from '../components/ui';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import { relativeTime } from '../lib/format';

const CATEGORIES: { id: MemoryCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'preference', label: 'Preferences' },
  { id: 'fact', label: 'Facts' },
  { id: 'project', label: 'Projects' },
  { id: 'goal', label: 'Goals' },
  { id: 'other', label: 'Other' },
];

const EMPTY_FORM = { category: 'fact' as MemoryCategory, title: '', content: '', pinned: false };

export default function MemoryPage() {
  const { toast, refreshStatus, updatePrefs, prefs } = useApp();
  const [memories, setMemories] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<MemoryCategory | 'all'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Memory | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const load = useCallback(
    async (query = '') => {
      try {
        const result = await api.memories(query);
        setMemories(result.memories);
      } catch (error) {
        toast((error as Error).message, 'error');
      } finally {
        setLoading(false);
      }
    },
    [toast],
  );

  useEffect(() => {
    const timer = setTimeout(() => void load(search), 250);
    return () => clearTimeout(timer);
  }, [search, load]);

  const filtered = useMemo(
    () => (category === 'all' ? memories : memories.filter((m) => m.category === category)),
    [memories, category],
  );

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = (memory: Memory) => {
    setEditing(memory);
    setForm({ category: memory.category, title: memory.title, content: memory.content, pinned: memory.pinned });
    setModalOpen(true);
  };

  const save = async () => {
    if (!form.title.trim() || !form.content.trim()) {
      toast('Title and content are required.', 'error');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        const result = await api.updateMemory(editing.id, form);
        setMemories((current) => current.map((m) => (m.id === editing.id ? result.memory : m)));
        toast('Memory updated', 'success');
      } else {
        const result = await api.addMemory(form);
        setMemories((current) => [result.memory, ...current]);
        toast('Memory saved', 'success');
      }
      setModalOpen(false);
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1800);
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const togglePin = async (memory: Memory) => {
    try {
      const result = await api.updateMemory(memory.id, { pinned: !memory.pinned });
      setMemories((current) => current.map((m) => (m.id === memory.id ? result.memory : m)));
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const remove = async (memory: Memory) => {
    try {
      await api.deleteMemory(memory.id);
      setMemories((current) => current.filter((m) => m.id !== memory.id));
      toast('Memory deleted', 'success');
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted/60" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search saved memory…"
            className="field pl-9"
            aria-label="Search memory"
          />
        </div>
        <button type="button" className="btn-primary" onClick={openAdd}>
          <Plus size={15} /> New memory
        </button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setCategory(item.id)}
            className={`rounded-md border px-2.5 py-1 font-tech text-[10px] uppercase tracking-wider transition ${
              category === item.id
                ? 'border-cyan/40 bg-cyan/10 text-cyan'
                : 'border-white/10 bg-white/[0.02] text-muted hover:text-ink'
            }`}
          >
            {item.label}
            <span className="ml-1.5 text-muted/50">
              {item.id === 'all' ? memories.length : memories.filter((m) => m.category === item.id).length}
            </span>
          </button>
        ))}
        <SavedFlash show={savedFlash} />
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan/10 bg-cyan/[0.03] px-3 py-2">
        <p className="flex items-center gap-2 text-[11.5px] text-muted">
          <ShieldAlert size={13} className="text-cyan/70" />
          Memory is injected into the assistant context only when enabled. Credentials are refused by design.
        </p>
        <label className="flex items-center gap-2 text-[11px] text-muted">
          <input
            type="checkbox"
            checked={!!prefs?.memory.includeInPrompt}
            onChange={(event) =>
              void updatePrefs({ memory: { includeInPrompt: event.target.checked } })
            }
            className="accent-cyan"
          />
          include in prompts
        </label>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Spinner className="h-5 w-5 text-cyan/60" />
        </div>
      ) : filtered.length === 0 ? (
        <Panel>
          <Empty
            icon={<Brain size={28} />}
            title={search ? 'No memory matched that search' : 'Memory core is empty'}
            subtitle={
              search
                ? 'Try a different keyword, or clear the search to see everything.'
                : 'Add preferences, facts and project context here. The assistant can also propose memories for your approval.'
            }
            action={
              <button type="button" className="btn-ghost" onClick={openAdd}>
                <Plus size={14} /> Add the first memory
              </button>
            }
          />
        </Panel>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((memory) => (
            <article key={memory.id} className="panel group flex flex-col p-3.5 transition hover:border-cyan/25">
              <div className="mb-1.5 flex items-center gap-2">
                <span className="rounded border border-cyan/20 bg-cyan/[0.06] px-1.5 py-0.5 font-tech text-[9px] uppercase tracking-wider text-cyan">
                  {memory.category}
                </span>
                {memory.pinned && <Pin size={11} className="text-cyan" />}
                <span className="ml-auto font-mono text-[9px] text-muted/45">{memory.source}</span>
              </div>
              <h3 className="font-tech text-[13.5px] font-semibold leading-snug text-ink">{memory.title}</h3>
              <p className="mt-1 line-clamp-4 flex-1 whitespace-pre-wrap text-[12px] leading-relaxed text-muted">
                {memory.content}
              </p>
              <div className="mt-2.5 flex items-center gap-1 border-t border-cyan/[0.08] pt-2">
                <span className="font-mono text-[9.5px] text-muted/50">{relativeTime(memory.updatedAt)}</span>
                <div className="ml-auto flex items-center gap-0.5 opacity-60 transition group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => void togglePin(memory)}
                    className={`btn-icon h-6 w-6 ${memory.pinned ? 'text-cyan' : ''}`}
                    aria-label={memory.pinned ? 'Unpin memory' : 'Pin memory'}
                  >
                    <Pin size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(memory)}
                    className="btn-icon h-6 w-6"
                    aria-label="Edit memory"
                  >
                    <Pencil size={12} />
                  </button>
                  <ConfirmButton
                    onConfirm={() => void remove(memory)}
                    label="Delete memory"
                    className="btn-icon h-6 w-6 hover:text-neg"
                  />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Modal
        open={modalOpen}
        title={editing ? 'Edit memory' : 'New memory'}
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving}>
              {saving ? <Spinner className="h-4 w-4" /> : <Sparkles size={14} />} {editing ? 'Save changes' : 'Save memory'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1.5 block font-tech text-[11px] uppercase tracking-[0.16em] text-muted">Category</span>
            <select
              value={form.category}
              onChange={(event) => setForm({ ...form, category: event.target.value as MemoryCategory })}
              className="field"
            >
              {CATEGORIES.filter((c) => c.id !== 'all').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block font-tech text-[11px] uppercase tracking-[0.16em] text-muted">Title</span>
            <input
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              className="field"
              maxLength={160}
              placeholder="e.g. Preferred answer style"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block font-tech text-[11px] uppercase tracking-[0.16em] text-muted">Content</span>
            <textarea
              value={form.content}
              onChange={(event) => setForm({ ...form, content: event.target.value })}
              className="field min-h-[110px] resize-y"
              maxLength={4000}
              placeholder="The fact or preference to remember. Never store credentials here."
            />
          </label>
          <label className="flex items-center gap-2 text-[12px] text-muted">
            <input
              type="checkbox"
              checked={form.pinned}
              onChange={(event) => setForm({ ...form, pinned: event.target.checked })}
              className="accent-cyan"
            />
            Pin to the top and prioritise in prompts
          </label>
        </div>
      </Modal>
    </div>
  );
}
