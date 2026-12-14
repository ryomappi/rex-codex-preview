import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Thread } from './sessions.ts'

test('follow only assistant text, across split UTF-8 and incomplete records', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rex-log-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'sample.jsonl')
  const message = (text: string, phase = 'final_answer', role = 'assistant') =>
    JSON.stringify({
      type: 'response_item',
      payload: {
        type: 'message',
        role,
        phase,
        content: [{ type: 'output_text', text }],
      },
    }) + '\n'
  const bytes = Buffer.from(message('日本語'))
  const cut = bytes.indexOf('日') + 1
  writeFileSync(
    file,
    message('ignore', 'final_answer', 'user') +
      message('ignore', 'analysis') +
      '{"type":"event_msg","payload":{"type":"task_complete","last_agent_message":"duplicate"}}\n' +
      message('進捗', 'commentary'),
  )
  appendFileSync(file, bytes.subarray(0, cut))
  const thread = new Thread(file)
  thread.update()
  assert.equal(thread.note, '進捗')
  assert.deepEqual(thread.answers, [])
  appendFileSync(file, bytes.subarray(cut))
  appendFileSync(
    file,
    message('次の回答<oai-mem-citation>hidden</oai-mem-citation>'),
  )
  thread.update()
  thread.update()
  assert.deepEqual(thread.answers, ['日本語', '次の回答'])
  assert.equal(thread.note, '')
  writeFileSync(file, message('再開'))
  thread.update()
  assert.deepEqual(thread.answers, ['再開'])
})

test('malformed JSONL fields do not hide subsequent valid assistant text', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rex-invalid-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'sample.jsonl')
  const message = { type: 'message', role: 'assistant' }
  const content = [
    null,
    { type: 'output_text', text: 1 },
    { type: 'output_text', text: 'Valid' },
  ]
  const rows = [
    null,
    { type: 'session_meta', payload: { cwd: '/alpha' } },
    { type: 'turn_context', payload: { cwd: {} } },
    { type: 'response_item', payload: { ...message, content: null } },
    { type: 'response_item', payload: { ...message, content } },
  ]
  writeFileSync(file, rows.map((row) => JSON.stringify(row) + '\n').join(''))
  const thread = new Thread(file)
  thread.update()
  assert.deepEqual(thread.answers, ['Valid'])
  assert.deepEqual(thread.bases, ['/alpha'])
})
