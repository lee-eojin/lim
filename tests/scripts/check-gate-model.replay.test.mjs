import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gateDecision } from '../../plugins/review-loop/skills/review-loop/scripts/loop.mjs';
import { compareTrace, replayTrace } from '../../scripts/gate-model/replay.mjs';
import { temporaryFolder } from '../temp-folders.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const loopScript = path.join(root, 'plugins', 'review-loop', 'skills', 'review-loop', 'scripts', 'loop.mjs');
const traces = JSON.parse(readFileSync(path.join(root, 'scripts', 'gate-model', 'traces.json'), 'utf8'));

test('each committed TLC trace matches the real loop.mjs gate', async () => {
  assert.equal(traces.traces.length, 300);
  for (const trace of traces.traces) {
    const folder = temporaryFolder('gate-replay-');
    const observed = await replayTrace(folder, trace.steps, { loopScript, gateDecision });
    assert.equal(compareTrace(trace.checks, observed), null, `${trace.name}: ${trace.steps.join(' ')}`);
  }
});
