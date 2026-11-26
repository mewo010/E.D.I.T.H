import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.DATABASE_PATH = path.join(os.tmpdir(), `edith-tools-${process.pid}.db`);

const { executeTool, openAiToolDefinitions, toolCatalogue, getTool } = await import('../server/ai/tools.js');

test('calculator tool executes with validated args', async () => {
  const result = await executeTool('calculator', { expression: '(1200 * 0.18) / 3' });
  assert.equal(result.ok, true);
  assert.match(result.summary, /= 72/);
});

test('tool argument validation rejects bad payloads', async () => {
  const missing = await executeTool('calculator', {});
  assert.equal(missing.ok, false);
  assert.match(missing.summary, /Invalid arguments/);

  const wrongType = await executeTool('calculator', { expression: 42 });
  assert.equal(wrongType.ok, false);
});

test('unknown tools cannot be executed', async () => {
  const result = await executeTool('run_shell', { command: 'rm -rf /' });
  assert.equal(result.ok, false);
  assert.match(result.summary, /Unknown tool/);
});

test('task tools persist through the database', async () => {
  const created = await executeTool('create_task', { title: 'Review EDITH', priority: 'high' });
  assert.equal(created.ok, true);
  const listed = await executeTool('list_tasks', {});
  assert.equal(listed.ok, true);
  assert.match(listed.summary, /Review EDITH/);
  const completed = await executeTool('complete_task', { task: 'Review EDITH' });
  assert.equal(completed.ok, true);
  assert.match(completed.summary, /complete/);
});

test('memory tool is gated behind confirmation', () => {
  const tool = getTool('save_memory');
  assert.equal(tool?.requiresConfirmation, true);
  const catalogue = toolCatalogue();
  assert.equal(catalogue.find((t) => t.id === 'save_memory')?.requiresConfirmation, true);
});

test('tool definitions use the OpenAI function shape and hide unconfigured tools', () => {
  const withoutSearchKey = openAiToolDefinitions();
  assert.equal(withoutSearchKey.some((d) => d.function.name === 'web_search'), false);
  const statusDeclaration = withoutSearchKey.find((d) => d.function.name === 'app_status');
  assert.ok(statusDeclaration);
  assert.equal('parameters' in statusDeclaration.function, false);
  assert.ok(withoutSearchKey.every((d) => d.type === 'function'));
  assert.ok(withoutSearchKey.some((d) => d.function.name === 'calculator'));
});

test('datetime tool honours timezones and rejects invalid ones', async () => {
  const good = await executeTool('current_datetime', { timezone: 'Europe/London' });
  assert.equal(good.ok, true);
  const bad = await executeTool('current_datetime', { timezone: 'Mars/Olympus' });
  assert.equal(bad.ok, false);
});
