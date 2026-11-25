import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Note, Priority, Project, Reminder, Task } from '@shared/types';
import {
  Bell,
  CalendarClock,
  Check,
  CircleDashed,
  FolderKanban,
  ListTodo,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Timer,
  Trash2,
} from 'lucide-react';
import { Chip, ConfirmButton, Empty, Modal, Panel, Spinner } from '../components/ui';
import { useApp } from '../context/AppContext';
import { api } from '../lib/api';
import {
  formatDate,
  formatDateTime,
  isOverdue,
  isToday,
  priorityTone,
  relativeTime,
  toDateInputValue,
  untilTime,
} from '../lib/format';

const TABS = [
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'notes', label: 'Notes', icon: StickyNote },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
] as const;
type TabId = (typeof TABS)[number]['id'];

export default function Productivity() {
  const { toast, refreshStatus, status } = useApp();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = (searchParams.get('tab') as TabId | null) ?? 'tasks';
  const tab: TabId = TABS.some((t) => t.id === tabParam) ? tabParam : 'tasks';

  const [tasks, setTasks] = useState<Task[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'todo' | 'in_progress' | 'done'>('all');
  const [noteSearch, setNoteSearch] = useState('');
  const [showDismissed, setShowDismissed] = useState(false);

  // task composer
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<Priority>('medium');
  const [taskDue, setTaskDue] = useState('');
  const [taskProject, setTaskProject] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  // reminder composer
  const [reminderTitle, setReminderTitle] = useState('');
  const [reminderWhen, setReminderWhen] = useState('');
  const [reminderNotes, setReminderNotes] = useState('');
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);

  // note editor
  const [noteOpen, setNoteOpen] = useState(false);
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [noteForm, setNoteForm] = useState({ title: '', content: '', tags: '' });

  // project editor
  const [projectOpen, setProjectOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [projectForm, setProjectForm] = useState({ name: '', description: '', status: 'active' as Project['status'], progress: 0 });

  const reload = useCallback(async () => {
    try {
      const [taskResult, reminderResult, noteResult, projectResult] = await Promise.all([
        api.tasks(''),
        api.reminders(true),
        api.notes(''),
        api.projects(),
      ]);
      setTasks(taskResult.tasks);
      setReminders(reminderResult.reminders);
      setNotes(noteResult.notes);
      setProjects(projectResult.projects);
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const visibleTasks = useMemo(
    () => (statusFilter === 'all' ? tasks : tasks.filter((t) => t.status === statusFilter)),
    [tasks, statusFilter],
  );
  const visibleNotes = useMemo(() => {
    const q = noteSearch.trim().toLowerCase();
    if (!q) return notes;
    return notes.filter((n) => n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q));
  }, [notes, noteSearch]);
  const visibleReminders = useMemo(
    () => (showDismissed ? reminders : reminders.filter((r) => !r.dismissed)),
    [reminders, showDismissed],
  );

  const setTab = (id: TabId) => setSearchParams({ tab: id }, { replace: true });

  const afterChange = () => {
    void reload();
    void refreshStatus();
  };

  // ── Tasks ──
  const addTask = async () => {
    if (!taskTitle.trim()) return;
    setAddingTask(true);
    try {
      await api.addTask({
        title: taskTitle.trim(),
        priority: taskPriority,
        dueDate: taskDue ? new Date(taskDue).toISOString() : null,
        projectId: taskProject || null,
      });
      setTaskTitle('');
      setTaskDue('');
      setTaskProject('');
      setTaskPriority('medium');
      toast('Task created', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    } finally {
      setAddingTask(false);
    }
  };

  const toggleTask = async (task: Task) => {
    try {
      const result = await api.updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' });
      setTasks((current) => current.map((t) => (t.id === task.id ? result.task : t)));
      void refreshStatus();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const saveTask = async () => {
    if (!editingTask) return;
    try {
      await api.updateTask(editingTask.id, {
        title: editingTask.title,
        description: editingTask.description,
        priority: editingTask.priority,
        status: editingTask.status,
        dueDate: editingTask.dueDate,
        projectId: editingTask.projectId,
      });
      setEditingTask(null);
      toast('Task updated', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const removeTask = async (id: string) => {
    try {
      await api.deleteTask(id);
      afterChange();
      toast('Task deleted', 'success');
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  // ── Reminders ──
  const addReminder = async () => {
    if (!reminderTitle.trim() || !reminderWhen) {
      toast('A title and time are required.', 'error');
      return;
    }
    try {
      await api.addReminder({
        title: reminderTitle.trim(),
        notes: reminderNotes.trim(),
        remindAt: new Date(reminderWhen).toISOString(),
      });
      setReminderTitle('');
      setReminderWhen('');
      setReminderNotes('');
      toast('Reminder created', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const dismissReminder = async (reminder: Reminder) => {
    try {
      await api.updateReminder(reminder.id, { dismissed: !reminder.dismissed });
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  const saveReminder = async () => {
    if (!editingReminder) return;
    try {
      await api.updateReminder(editingReminder.id, {
        title: editingReminder.title,
        notes: editingReminder.notes,
        remindAt: editingReminder.remindAt,
      });
      setEditingReminder(null);
      toast('Reminder updated', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  // ── Notes ──
  const openNote = (note: Note | null) => {
    setEditingNote(note);
    setNoteForm(
      note ? { title: note.title, content: note.content, tags: note.tags.join(', ') } : { title: '', content: '', tags: '' },
    );
    setNoteOpen(true);
  };

  const saveNote = async () => {
    if (!noteForm.title.trim()) {
      toast('A note title is required.', 'error');
      return;
    }
    try {
      const tags = noteForm.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10);
      if (editingNote) await api.updateNote(editingNote.id, { title: noteForm.title, content: noteForm.content, tags });
      else await api.addNote({ title: noteForm.title, content: noteForm.content, tags });
      setNoteOpen(false);
      toast(editingNote ? 'Note updated' : 'Note saved', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  // ── Projects ──
  const openProject = (project: Project | null) => {
    setEditingProject(project);
    setProjectForm(
      project
        ? { name: project.name, description: project.description, status: project.status, progress: project.progress }
        : { name: '', description: '', status: 'active', progress: 0 },
    );
    setProjectOpen(true);
  };

  const saveProject = async () => {
    if (!projectForm.name.trim()) {
      toast('A project name is required.', 'error');
      return;
    }
    try {
      if (editingProject) await api.updateProject(editingProject.id, projectForm);
      else await api.addProject({ name: projectForm.name, description: projectForm.description });
      setProjectOpen(false);
      toast(editingProject ? 'Project updated' : 'Project created', 'success');
      afterChange();
    } catch (error) {
      toast((error as Error).message, 'error');
    }
  };

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-cyan/10 bg-panel/40 p-1">
          {TABS.map((item) => {
            const Icon = item.icon;
            const count =
              item.id === 'tasks'
                ? tasks.filter((t) => t.status !== 'done').length
                : item.id === 'reminders'
                  ? reminders.filter((r) => !r.dismissed).length
                  : item.id === 'notes'
                    ? notes.length
                    : projects.length;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-[12.5px] transition ${
                  tab === item.id ? 'bg-cyan/15 text-ink shadow-[inset_0_0_0_1px_rgba(0,200,255,0.2)]' : 'text-muted hover:text-ink'
                }`}
                aria-selected={tab === item.id}
                role="tab"
              >
                <Icon size={14} className={tab === item.id ? 'text-cyan' : ''} />
                {item.label}
                <span className="font-mono text-[9.5px] text-muted/60">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-3 text-[11px] text-muted">
          <span className="flex items-center gap-1">
            <CircleDashed size={12} /> {status?.counts.tasksOpen ?? 0} open
          </span>
          <span className="flex items-center gap-1 text-pos">
            <Check size={12} /> {status?.counts.tasksDone ?? 0} done
          </span>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-20">
          <Spinner className="h-5 w-5 text-cyan/60" />
        </div>
      ) : (
        <>
          {tab === 'tasks' && (
            <div className="space-y-3">
              <Panel className="p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label className="hud-label" htmlFor="task-title">
                      New task
                    </label>
                    <input
                      id="task-title"
                      value={taskTitle}
                      onChange={(event) => setTaskTitle(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void addTask();
                      }}
                      placeholder="What needs to happen?"
                      className="field mt-1"
                    />
                  </div>
                  <div>
                    <label className="hud-label" htmlFor="task-priority">
                      Priority
                    </label>
                    <select
                      id="task-priority"
                      value={taskPriority}
                      onChange={(event) => setTaskPriority(event.target.value as Priority)}
                      className="field mt-1 sm:w-[110px]"
                    >
                      {['low', 'medium', 'high', 'critical'].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="hud-label" htmlFor="task-due">
                      Due
                    </label>
                    <input
                      id="task-due"
                      type="datetime-local"
                      value={taskDue}
                      onChange={(event) => setTaskDue(event.target.value)}
                      className="field mt-1 sm:w-[190px]"
                    />
                  </div>
                  {projects.length > 0 && (
                    <div>
                      <label className="hud-label" htmlFor="task-project">
                        Project
                      </label>
                      <select
                        id="task-project"
                        value={taskProject}
                        onChange={(event) => setTaskProject(event.target.value)}
                        className="field mt-1 sm:w-[150px]"
                      >
                        <option value="">none</option>
                        {projects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <button type="button" className="btn-primary h-[38px]" onClick={() => void addTask()} disabled={addingTask || !taskTitle.trim()}>
                    {addingTask ? <Spinner className="h-4 w-4" /> : <Plus size={15} />} Add
                  </button>
                </div>
              </Panel>

              <div className="flex flex-wrap gap-1.5">
                {(['all', 'todo', 'in_progress', 'done'] as const).map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => setStatusFilter(filter)}
                    className={`rounded border px-2 py-1 font-tech text-[10px] uppercase tracking-wider transition ${
                      statusFilter === filter ? 'border-cyan/40 bg-cyan/10 text-cyan' : 'border-white/10 text-muted hover:text-ink'
                    }`}
                  >
                    {filter.replace('_', ' ')}
                  </button>
                ))}
              </div>

              <Panel>
                {visibleTasks.length === 0 ? (
                  <Empty icon={<ListTodo size={26} />} title="No tasks here" subtitle="Add a task above, or ask E.D.I.T.H. to create one." />
                ) : (
                  <ul className="divide-y divide-cyan/[0.07]">
                    {visibleTasks.map((task) => (
                      <li key={task.id} className="group flex items-start gap-2.5 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() => void toggleTask(task)}
                          className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border transition ${
                            task.status === 'done'
                              ? 'border-pos/60 bg-pos/20 text-pos'
                              : 'border-cyan/30 text-transparent hover:border-cyan hover:text-cyan'
                          }`}
                          style={{ height: 18, width: 18 }}
                          aria-label={task.status === 'done' ? 'Mark as not done' : 'Mark as done'}
                        >
                          <Check size={12} />
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className={`text-[13px] ${task.status === 'done' ? 'text-muted line-through' : 'text-ink'}`}>
                              {task.title}
                            </p>
                            <span className={`rounded border px-1.5 py-0.5 font-tech text-[9px] uppercase tracking-wider ${priorityTone(task.priority)}`}>
                              {task.priority}
                            </span>
                            {task.projectName && <Chip tone="muted">{task.projectName}</Chip>}
                            {task.status === 'in_progress' && <Chip tone="warn">in progress</Chip>}
                          </div>
                          {task.description && (
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{task.description}</p>
                          )}
                          <p className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[9.5px] uppercase tracking-wide text-muted/50">
                            {task.dueDate ? (
                              <span className={isOverdue(task.dueDate) && task.status !== 'done' ? 'text-neg' : isToday(task.dueDate) ? 'text-warn' : ''}>
                                <CalendarClock size={9} className="mr-1 inline" />
                                {formatDate(task.dueDate)}
                              </span>
                            ) : (
                              <span>no due date</span>
                            )}
                            <span>· {relativeTime(task.createdAt)}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button type="button" className="btn-icon h-7 w-7" onClick={() => setEditingTask(task)} aria-label="Edit task">
                            <Pencil size={12} />
                          </button>
                          <ConfirmButton
                            onConfirm={() => void removeTask(task.id)}
                            label="Delete task"
                            className="btn-icon h-7 w-7 hover:text-neg"
                            icon={<Trash2 size={12} />}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          )}

          {tab === 'reminders' && (
            <div className="space-y-3">
              <Panel className="p-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1">
                    <label className="hud-label" htmlFor="reminder-title">
                      New reminder
                    </label>
                    <input
                      id="reminder-title"
                      value={reminderTitle}
                      onChange={(event) => setReminderTitle(event.target.value)}
                      placeholder="Remind me to…"
                      className="field mt-1"
                    />
                  </div>
                  <div>
                    <label className="hud-label" htmlFor="reminder-when">
                      When
                    </label>
                    <input
                      id="reminder-when"
                      type="datetime-local"
                      value={reminderWhen}
                      onChange={(event) => setReminderWhen(event.target.value)}
                      className="field mt-1 sm:w-[190px]"
                    />
                  </div>
                  <button type="button" className="btn-primary h-[38px]" onClick={() => void addReminder()} disabled={!reminderTitle.trim() || !reminderWhen}>
                    <Plus size={15} /> Add
                  </button>
                </div>
              </Panel>

              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-[11.5px] text-muted">
                  <input
                    type="checkbox"
                    checked={showDismissed}
                    onChange={(event) => setShowDismissed(event.target.checked)}
                    className="accent-cyan"
                  />
                  Show dismissed
                </label>
                <span className="font-mono text-[10px] text-muted/50">
                  {visibleReminders.filter((r) => !r.dismissed).length} active
                </span>
              </div>

              <Panel>
                {visibleReminders.length === 0 ? (
                  <Empty icon={<Bell size={26} />} title="No reminders" subtitle="Reminders are surfaced on the dashboard when they come due." />
                ) : (
                  <ul className="divide-y divide-cyan/[0.07]">
                    {visibleReminders.map((reminder) => (
                      <li key={reminder.id} className={`group flex items-start gap-2.5 px-3.5 py-2.5 ${reminder.dismissed ? 'opacity-50' : ''}`}>
                        <Bell size={14} className={`mt-0.5 shrink-0 ${isOverdue(reminder.remindAt) && !reminder.dismissed ? 'text-warn' : 'text-cyan/70'}`} />
                        <div className="min-w-0 flex-1">
                          <p className={`text-[13px] ${reminder.dismissed ? 'line-through' : 'text-ink'}`}>{reminder.title}</p>
                          {reminder.notes && <p className="mt-0.5 text-[11.5px] text-muted">{reminder.notes}</p>}
                          <p className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[9.5px] uppercase tracking-wide text-muted/55">
                            <span><Timer size={9} className="mr-1 inline" />{formatDateTime(reminder.remindAt)}</span>
                            <span className={isOverdue(reminder.remindAt) && !reminder.dismissed ? 'text-warn' : 'text-cyan/60'}>
                              {untilTime(reminder.remindAt)}
                            </span>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button type="button" className="btn-icon h-7 w-7" onClick={() => void dismissReminder(reminder)} aria-label={reminder.dismissed ? 'Restore reminder' : 'Dismiss reminder'}>
                            <Check size={12} />
                          </button>
                          <button type="button" className="btn-icon h-7 w-7" onClick={() => setEditingReminder(reminder)} aria-label="Edit reminder">
                            <Pencil size={12} />
                          </button>
                          <ConfirmButton
                            onConfirm={async () => {
                              await api.deleteReminder(reminder.id);
                              afterChange();
                            }}
                            label="Delete reminder"
                            className="btn-icon h-7 w-7 hover:text-neg"
                            icon={<Trash2 size={12} />}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          )}

          {tab === 'notes' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted/60" />
                  <input
                    value={noteSearch}
                    onChange={(event) => setNoteSearch(event.target.value)}
                    placeholder="Search notes…"
                    className="field pl-9"
                    aria-label="Search notes"
                  />
                </div>
                <button type="button" className="btn-primary" onClick={() => openNote(null)}>
                  <Plus size={15} /> New note
                </button>
              </div>
              {visibleNotes.length === 0 ? (
                <Panel>
                  <Empty
                    icon={<StickyNote size={26} />}
                    title={noteSearch ? 'No notes matched' : 'No notes yet'}
                    subtitle="Capture research, snippets and project context. Notes are searchable by the assistant."
                    action={
                      <button type="button" className="btn-ghost" onClick={() => openNote(null)}>
                        <Plus size={14} /> Create a note
                      </button>
                    }
                  />
                </Panel>
              ) : (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {visibleNotes.map((note) => (
                    <article key={note.id} className="panel group flex flex-col p-3.5">
                      <h3 className="font-tech text-[13.5px] font-semibold text-ink">{note.title}</h3>
                      <p className="mt-1 line-clamp-5 flex-1 whitespace-pre-wrap text-[11.5px] leading-relaxed text-muted">
                        {note.content || 'Empty note'}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {note.tags.map((tag) => (
                          <span key={tag} className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[9px] text-muted">
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <div className="mt-2 flex items-center gap-1 border-t border-cyan/[0.08] pt-2">
                        <span className="font-mono text-[9.5px] text-muted/50">{relativeTime(note.updatedAt)}</span>
                        <div className="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button type="button" className="btn-icon h-6 w-6" onClick={() => openNote(note)} aria-label="Edit note">
                            <Pencil size={12} />
                          </button>
                          <ConfirmButton
                            onConfirm={async () => {
                              await api.deleteNote(note.id);
                              afterChange();
                            }}
                            label="Delete note"
                            className="btn-icon h-6 w-6 hover:text-neg"
                          />
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'projects' && (
            <div className="space-y-3">
              <div className="flex justify-end">
                <button type="button" className="btn-primary" onClick={() => openProject(null)}>
                  <Plus size={15} /> New project
                </button>
              </div>
              {projects.length === 0 ? (
                <Panel>
                  <Empty
                    icon={<FolderKanban size={26} />}
                    title="No projects yet"
                    subtitle="Group tasks and notes into projects to track progress."
                    action={
                      <button type="button" className="btn-ghost" onClick={() => openProject(null)}>
                        <Plus size={14} /> Create a project
                      </button>
                    }
                  />
                </Panel>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {projects.map((project) => {
                    const computed = project.taskCount ? Math.round(((project.doneCount ?? 0) / project.taskCount) * 100) : project.progress;
                    return (
                      <article key={project.id} className="panel group p-3.5">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <h3 className="font-tech text-[14px] font-semibold text-ink">{project.name}</h3>
                            <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{project.description || 'No description'}</p>
                          </div>
                          <Chip tone={project.status === 'active' ? 'cyan' : project.status === 'completed' ? 'pos' : 'muted'}>
                            {project.status}
                          </Chip>
                        </div>
                        <div className="mt-3">
                          <div className="mb-1 flex items-center justify-between font-mono text-[9.5px] text-muted/60">
                            <span>
                              progress {project.taskCount ? `· ${project.doneCount}/${project.taskCount} tasks` : '· manual'}
                            </span>
                            <span className="text-cyan">{computed}%</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                            <div
                              className="h-full rounded-full bg-gradient-to-r from-cyan to-blue transition-all"
                              style={{ width: `${computed}%` }}
                            />
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center gap-1">
                          <span className="font-mono text-[9.5px] text-muted/45">updated {relativeTime(project.updatedAt)}</span>
                          <div className="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                            <button type="button" className="btn-icon h-6 w-6" onClick={() => openProject(project)} aria-label="Edit project">
                              <Pencil size={12} />
                            </button>
                            <ConfirmButton
                              onConfirm={async () => {
                                await api.deleteProject(project.id);
                                afterChange();
                              }}
                              label="Delete project"
                              className="btn-icon h-6 w-6 hover:text-neg"
                            />
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Task edit modal */}
      <Modal
        open={!!editingTask}
        title="Edit task"
        onClose={() => setEditingTask(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEditingTask(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void saveTask()}>
              Save task
            </button>
          </>
        }
      >
        {editingTask && (
          <div className="space-y-3">
            <label className="block">
              <span className="hud-label">Title</span>
              <input
                className="field mt-1"
                value={editingTask.title}
                onChange={(event) => setEditingTask({ ...editingTask, title: event.target.value })}
              />
            </label>
            <label className="block">
              <span className="hud-label">Description</span>
              <textarea
                className="field mt-1 min-h-[80px] resize-y"
                value={editingTask.description}
                onChange={(event) => setEditingTask({ ...editingTask, description: event.target.value })}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="hud-label">Priority</span>
                <select
                  className="field mt-1"
                  value={editingTask.priority}
                  onChange={(event) => setEditingTask({ ...editingTask, priority: event.target.value as Priority })}
                >
                  {['low', 'medium', 'high', 'critical'].map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="hud-label">Status</span>
                <select
                  className="field mt-1"
                  value={editingTask.status}
                  onChange={(event) => setEditingTask({ ...editingTask, status: event.target.value as Task['status'] })}
                >
                  <option value="todo">todo</option>
                  <option value="in_progress">in progress</option>
                  <option value="done">done</option>
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="hud-label">Due date</span>
                <input
                  type="datetime-local"
                  className="field mt-1"
                  value={toDateInputValue(editingTask.dueDate)}
                  onChange={(event) =>
                    setEditingTask({
                      ...editingTask,
                      dueDate: event.target.value ? new Date(event.target.value).toISOString() : null,
                    })
                  }
                />
              </label>
              <label className="block">
                <span className="hud-label">Project</span>
                <select
                  className="field mt-1"
                  value={editingTask.projectId ?? ''}
                  onChange={(event) => setEditingTask({ ...editingTask, projectId: event.target.value || null })}
                >
                  <option value="">none</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        )}
      </Modal>

      {/* Reminder edit modal */}
      <Modal
        open={!!editingReminder}
        title="Edit reminder"
        onClose={() => setEditingReminder(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEditingReminder(null)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void saveReminder()}>
              Save reminder
            </button>
          </>
        }
      >
        {editingReminder && (
          <div className="space-y-3">
            <label className="block">
              <span className="hud-label">Title</span>
              <input
                className="field mt-1"
                value={editingReminder.title}
                onChange={(event) => setEditingReminder({ ...editingReminder, title: event.target.value })}
              />
            </label>
            <label className="block">
              <span className="hud-label">Notes</span>
              <textarea
                className="field mt-1 min-h-[70px] resize-y"
                value={editingReminder.notes}
                onChange={(event) => setEditingReminder({ ...editingReminder, notes: event.target.value })}
              />
            </label>
            <label className="block">
              <span className="hud-label">Time</span>
              <input
                type="datetime-local"
                className="field mt-1"
                value={toDateInputValue(editingReminder.remindAt)}
                onChange={(event) =>
                  setEditingReminder({
                    ...editingReminder,
                    remindAt: event.target.value ? new Date(event.target.value).toISOString() : editingReminder.remindAt,
                  })
                }
              />
            </label>
          </div>
        )}
      </Modal>

      {/* Note modal */}
      <Modal
        open={noteOpen}
        title={editingNote ? 'Edit note' : 'New note'}
        onClose={() => setNoteOpen(false)}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setNoteOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void saveNote()}>
              {editingNote ? 'Save changes' : 'Create note'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="hud-label">Title</span>
            <input
              className="field mt-1"
              value={noteForm.title}
              onChange={(event) => setNoteForm({ ...noteForm, title: event.target.value })}
              placeholder="Note title"
            />
          </label>
          <label className="block">
            <span className="hud-label">Tags (comma separated)</span>
            <input
              className="field mt-1"
              value={noteForm.tags}
              onChange={(event) => setNoteForm({ ...noteForm, tags: event.target.value })}
              placeholder="research, api, architecture"
            />
          </label>
          <label className="block">
            <span className="hud-label">Content (Markdown supported)</span>
            <textarea
              className="field mt-1 min-h-[220px] resize-y font-mono text-[12.5px]"
              value={noteForm.content}
              onChange={(event) => setNoteForm({ ...noteForm, content: event.target.value })}
              placeholder="Write anything…"
            />
          </label>
        </div>
      </Modal>

      {/* Project modal */}
      <Modal
        open={projectOpen}
        title={editingProject ? 'Edit project' : 'New project'}
        onClose={() => setProjectOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setProjectOpen(false)}>
              Cancel
            </button>
            <button type="button" className="btn-primary" onClick={() => void saveProject()}>
              {editingProject ? 'Save project' : 'Create project'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="hud-label">Name</span>
            <input
              className="field mt-1"
              value={projectForm.name}
              onChange={(event) => setProjectForm({ ...projectForm, name: event.target.value })}
              placeholder="Project name"
            />
          </label>
          <label className="block">
            <span className="hud-label">Description</span>
            <textarea
              className="field mt-1 min-h-[90px] resize-y"
              value={projectForm.description}
              onChange={(event) => setProjectForm({ ...projectForm, description: event.target.value })}
              placeholder="Goal and scope"
            />
          </label>
          {editingProject && (
            <>
              <label className="block">
                <span className="hud-label">Status</span>
                <select
                  className="field mt-1"
                  value={projectForm.status}
                  onChange={(event) => setProjectForm({ ...projectForm, status: event.target.value as Project['status'] })}
                >
                  <option value="active">active</option>
                  <option value="paused">paused</option>
                  <option value="completed">completed</option>
                </select>
              </label>
              <label className="block">
                <span className="hud-label">Manual progress — {projectForm.progress}%</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={projectForm.progress}
                  onChange={(event) => setProjectForm({ ...projectForm, progress: Number(event.target.value) })}
                  className="mt-2 w-full accent-cyan"
                />
                <span className="mt-1 block text-[10.5px] text-muted/70">
                  Ignored while the project has tasks; progress then derives from completed tasks.
                </span>
              </label>
            </>
          )}
        </div>
      </Modal>
    </div>
  );
}
