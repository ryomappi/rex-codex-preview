import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Thread } from '../src/session/sessions.ts'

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
  assert.deepEqual(
    thread.turns.map((t) => t.answer),
    [],
  )
  appendFileSync(file, bytes.subarray(cut))
  appendFileSync(
    file,
    message('次の回答<oai-mem-citation>hidden</oai-mem-citation>'),
  )
  thread.update()
  thread.update()
  assert.deepEqual(
    thread.turns.map((t) => t.answer),
    ['日本語', '次の回答'],
  )
  assert.equal(thread.note, '')
  writeFileSync(file, message('再開'))
  thread.update()
  assert.deepEqual(
    thread.turns.map((t) => t.answer),
    ['再開'],
  )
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
  assert.deepEqual(
    thread.turns.map((t) => t.answer),
    ['Valid'],
  )
  assert.deepEqual(
    thread.turns.map((t) => t.base),
    ['/alpha'],
  )
})

test('pair user input with the next final answer and keep unanswered questions', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rex-turns-'))
  t.after(() => rmSync(dir, { recursive: true }))
  const file = join(dir, 'sample.jsonl')
  const input = (text: string, role = 'user', phase?: string) =>
    JSON.stringify({
      type: 'response_item',
      payload: {
        type: 'message',
        role,
        phase,
        content: [
          { type: role === 'user' ? 'input_text' : 'output_text', text },
        ],
      },
    }) + '\n'
  writeFileSync(
    file,
    input('# AGENTS.md instructions for project') +
      input('<environment_context>hidden</environment_context>') +
      input('質問1') +
      input('<skill>hidden</skill>') +
      input('補足') +
      input('進捗', 'assistant', 'commentary') +
      input('回答1', 'assistant', 'final_answer') +
      input('質問2'),
  )
  const thread = new Thread(file)
  thread.update()
  assert.deepEqual(
    thread.turns.map((t) => [t.question, t.answer]),
    [
      ['質問1\n\n補足', '回答1'],
      ['質問2', ''],
    ],
  )
  assert.equal(thread.turns[1].pending, true)
  appendFileSync(file, input('回答2', 'assistant'))
  thread.update()
  assert.equal(thread.turns.length, 2)
  assert.equal(thread.turns[1].answer, '回答2')
  assert.equal(thread.turns[1].pending, undefined)
})
