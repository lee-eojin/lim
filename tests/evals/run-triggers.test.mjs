import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseOptions, serializeResults, summarizeTriggers, triggerArgs, triggerRecord } from '../../evals/review-loop/run-triggers.mjs';

const skillCall = (skill) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill } }] } });
const resultEvent = JSON.stringify({ type: 'result', subtype: 'success', total_cost_usd: 0.01 });

test('a trigger run that started review-loop and finished counts as started', () => {
  const record = triggerRecord({ id: 'gate', want: true, prompt: 'p' }, { stdout: [skillCall('review-loop:review-loop'), resultEvent].join('\n'), wallMs: 5 });
  assert.deepEqual([record.started, record.error], [true, undefined]);
});

test('a trigger run without a result event is an error, not a request that did not start the skill', () => {
  const record = triggerRecord({ id: 'gate', want: true, prompt: 'p' }, { stdout: '', stderr: 'Not logged in', code: 1, wallMs: 5 });
  assert.match(record.error, /Not logged in/);
  assert.deepEqual(summarizeTriggers([record]), { errors: 1, startedWhenWanted: 0, wanted: 0, startedWhenNotWanted: 0, notWanted: 0 });
});

test('a trigger run that hit the usage limit is an error, not a request that did not start the skill, and a max-turns stop is still counted', () => {
  const limitStream = readFileSync(new URL('./fixtures/usage-limit.stream.jsonl', import.meta.url), 'utf8');
  const limitResult = JSON.parse(limitStream.trim().split('\n').at(-1));
  const error = "usage limit: You've hit your 5-hour limit · resets 8:50pm (Asia/Seoul)";
  const run = (lines) => ({ stdout: lines.join('\n'), stderr: '', code: 0, wallMs: 5 });
  const wanted = triggerRecord({ id: 'gate', want: true, prompt: 'p' }, { stdout: limitStream, stderr: '', code: 1, wallMs: 237 });
  assert.deepEqual(wanted, { id: 'gate', want: true, prompt: 'p', skills: [], started: false, wallMs: 237, error });
  const notWanted = triggerRecord({ id: 'explain', want: false, prompt: 'q' }, { stdout: limitStream, stderr: '', code: 1, wallMs: 237 });
  assert.deepEqual([notWanted.started, notWanted.error], [false, error]);
  const afterSkill = triggerRecord({ id: 'gate', want: true, prompt: 'p' }, run([skillCall('review-loop:review-loop'), JSON.stringify(limitResult)]));
  assert.deepEqual([afterSkill.started, afterSkill.error], [true, error]);
  assert.deepEqual(summarizeTriggers([wanted]), { errors: 1, startedWhenWanted: 0, wanted: 0, startedWhenNotWanted: 0, notWanted: 0 });
  assert.deepEqual(summarizeTriggers([wanted, notWanted, afterSkill]), { errors: 3, startedWhenWanted: 0, wanted: 0, startedWhenNotWanted: 0, notWanted: 0 });

  const stops = [
    ['a max-turns stop', { subtype: 'error_max_turns', is_error: true }],
    ['a max-turns stop without is_error', { subtype: 'error_max_turns', is_error: false }],
    ['status 429 with is_error false', { subtype: 'success', is_error: false, api_error_status: 429 }],
    ['the limit sentence as a normal answer', { subtype: 'success', is_error: false, result: limitResult.result }],
  ];
  for (const [name, fields] of stops) {
    const result = JSON.stringify({ type: 'result', total_cost_usd: 0.02, num_turns: 2, ...fields });
    const started = triggerRecord({ id: 'gate', want: true, prompt: 'p' }, run([skillCall('review-loop:review-loop'), result]));
    assert.deepEqual([started.error, started.started, started.stop, started.costUsd], [undefined, true, fields.subtype, 0.02], name);
    const quiet = triggerRecord({ id: 'explain', want: false, prompt: 'q' }, run([result]));
    assert.deepEqual([quiet.error, quiet.started, quiet.stop], [undefined, false, fields.subtype], name);
    assert.deepEqual(summarizeTriggers([started, quiet, wanted]), { errors: 1, startedWhenWanted: 1, wanted: 1, startedWhenNotWanted: 0, notWanted: 1 }, name);
  }
});

test('saved trigger results escape the middle dot in a usage-limit message and parse back to the same text', () => {
  const error = "usage limit: You've hit your 5-hour limit \u00b7 resets 8:50pm (Asia/Seoul)";
  const dash = 'stopped \u2014 no review';
  const text = serializeResults({ records: [{ error, note: dash }] });
  assert.doesNotMatch(text, /[\u2014\u00b7]/);
  assert.match(text, /\\u00b7/);
  assert.equal(JSON.parse(text).records[0].error, error);
  assert.equal(JSON.parse(text).records[0].note, dash);
});

test('trigger runs get the tools of a normal session and the plugin', () => {
  const args = triggerArgs('commit this', 'opus', '/plugins/review-loop');
  assert.equal(args.includes('--tools'), false);
  assert.deepEqual(args.slice(args.indexOf('--plugin-dir'), args.indexOf('--plugin-dir') + 2), ['--plugin-dir', '/plugins/review-loop']);
});

test('each trigger set has unique ids and requests that should and should not start review-loop', () => {
  for (const name of ['tuning', 'held-out']) {
    const requests = JSON.parse(readFileSync(new URL(`../../evals/review-loop/triggers/${name}.json`, import.meta.url), 'utf8'));
    assert.equal(new Set(requests.map((request) => request.id)).size, requests.length, `${name} ids are unique`);
    assert.ok(requests.some((request) => request.want === true) && requests.some((request) => request.want === false), `${name} has both kinds`);
    assert.ok(requests.every((request) => typeof request.prompt === 'string' && request.prompt.length > 0), `${name} prompts are text`);
  }
  const tuning = JSON.parse(readFileSync(new URL('../../evals/review-loop/triggers/tuning.json', import.meta.url), 'utf8'));
  const heldOut = JSON.parse(readFileSync(new URL('../../evals/review-loop/triggers/held-out.json', import.meta.url), 'utf8'));
  assert.ok(tuning.some((request) => request.want === true && request.prompt === 'Review my uncommitted changes before I commit.'));
  assert.ok(heldOut.some((request) => request.want === true && /uncommitted changes before I commit/i.test(request.prompt)));
});

test('trigger options refuse a count that is not a whole number above 0', () => {
  for (const args of [['-j', '0'], ['--concurrency', 'two'], ['--timeout', '0']]) {
    assert.throws(() => parseOptions(args), /must be a whole number above 0/, args.join(' '));
  }
  assert.equal(parseOptions(['-j', '2', '--timeout', '60']).values.concurrency, '2');
  assert.equal(parseOptions(['--help', '-j', '0']).mode, 'help');
});
