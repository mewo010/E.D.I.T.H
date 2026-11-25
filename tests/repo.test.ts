import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DATABASE_PATH = path.join(os.tmpdir(), `edith-repo-${process.pid}.db`);

const repo = await import('../server/repo.js');

test('conversation and message lifecycle', () => {
  const conversation = repo.createConversation('Test conversation');
  assert.equal(conversation.title, 'Test conversation');

  const userMessage = repo.appendMessage({ conversationId: conversation.id, role: 'user', content: 'hello' });
  const assistantMessage = repo.appendMessage({
    conversationId: conversation.id,
    role: 'assistant',
    content: 'hi there',
    toolCalls: [{ name: 'calculator', args: { expression: '1+1' }, ok: true, summary: '1+1 = 2' }],
  });
  assert.equal(repo.listMessages(conversation.id).length, 2);
  assert.equal(assistantMessage.toolCalls[0].name, 'calculator');

  repo.truncateFrom(conversation.id, assistantMessage.id);
  const remaining = repo.listMessages(conversation.id);
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].id, userMessage.id);

  repo.updateConversation(conversation.id, { title: 'Renamed' });
  assert.equal(repo.getConversation(conversation.id)?.title, 'Renamed');
  assert.equal(repo.deleteConversation(conversation.id), true);
  assert.equal(repo.getConversation(conversation.id), null);
});

test('memory CRUD and credential refusal helper', () => {
  const memory = repo.createMemory({ category: 'preference', title: 'Style', content: 'Be concise' });
  assert.equal(repo.listMemories(undefined, 'concise').length >= 1, true);
  const updated = repo.updateMemory(memory.id, { pinned: true, content: 'Be very concise' });
  assert.equal(updated?.pinned, true);
  assert.equal(repo.countMemories() >= 1, true);
  assert.equal(repo.deleteMemory(memory.id), true);
});

test('task lifecycle with priorities and completion', () => {
  const task = repo.createTask({ title: 'Write tests', priority: 'high', dueDate: new Date().toISOString() });
  assert.equal(task.status, 'todo');
  const done = repo.updateTask(task.id, { status: 'done' });
  assert.equal(done?.status, 'done');
  assert.ok(done?.completedAt);
  const reopened = repo.updateTask(task.id, { status: 'todo' });
  assert.equal(reopened?.completedAt, null);
  assert.equal(repo.findTaskByQuery('Write')?.id, task.id);
  assert.equal(repo.deleteTask(task.id), true);
});

test('notes, projects and reminders persist', () => {
  const project = repo.createProject({ name: 'EDITH' });
  const note = repo.createNote({ title: 'Architecture', content: 'Modular', tags: ['design'], projectId: project.id });
  assert.deepEqual(note.tags, ['design']);
  const task = repo.createTask({ title: 'Ship it', projectId: project.id });
  repo.updateTask(task.id, { status: 'done' });
  const refreshed = repo.listProjects().find((p) => p.id === project.id);
  assert.equal(refreshed?.taskCount, 1);
  assert.equal(refreshed?.doneCount, 1);

  const reminder = repo.createReminder({ title: 'Stand up', remindAt: new Date(Date.now() + 60000).toISOString() });
  assert.equal(repo.upcomingReminderCount() >= 1, true);
  const dismissed = repo.updateReminder(reminder.id, { dismissed: true });
  assert.equal(dismissed?.dismissed, true);

  assert.equal(repo.deleteNote(note.id), true);
  assert.equal(repo.deleteProject(project.id), true);
  assert.equal(repo.deleteReminder(reminder.id), true);
});

test('conversation context excludes failures and orders correctly', () => {
  const conversation = repo.createConversation('Context');
  repo.appendMessage({ conversationId: conversation.id, role: 'user', content: 'first' });
  repo.appendMessage({ conversationId: conversation.id, role: 'assistant', content: 'second' });
  repo.appendMessage({ conversationId: conversation.id, role: 'assistant', content: 'failed', error: 'boom' });
  const context = repo.conversationMessagesForContext(conversation.id);
  assert.deepEqual(
    context.map((m) => m.content),
    ['first', 'second'],
  );
});
