import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const skill = readFileSync(fileURLToPath(new URL('../../plugins/review-loop/skills/review-loop/SKILL.md', import.meta.url)), 'utf8');
const reviewer = readFileSync(fileURLToPath(new URL('../../plugins/review-loop/agents/reviewer.md', import.meta.url)), 'utf8');
const description = /^description: (.+)$/m.exec(skill)?.[1] ?? '';

test('the review-loop skill description asks to start on a review of uncommitted changes before a commit', () => {
  assert.equal(description.split(/(?<=\.)\s+/).filter(Boolean).length <= 2, true);
  assert.match(description, /Review my uncommitted changes before I commit/);
  assert.match(description, /review uncommitted changes before a commit/i);
  assert.equal(skill.split('\n').length < 250, true);
});

test('the review-loop skill gives the reviewer the kept lines from loop start', () => {
  assert.match(skill, /`kept` from the same command, when it is not empty: each kept file, quoted line, severity, and title/);
  assert.match(skill, /An unchanged kept line is not a new finding/);
});

test('the reviewer keeps leftover debug output at P3 and does not re-raise an unchanged kept line', () => {
  assert.match(reviewer, /Sometimes the lines already recorded as keep: each has a file, a quoted line, a severity, and a title/);
  assert.match(reviewer, /Do not report that unchanged line as a finding, and do not raise it above the severity it was kept at/);
  assert.match(reviewer, /Leftover debug output is P3 unless it leaks a secret or a credential, or breaks a specified output format/);
  assert.match(reviewer, /If the quoted line changed, review the new line as usual/);
  assert.match(reviewer, /If the unchanged line now leaks a secret or a credential, or breaks a specified output format, you may raise it at P1 or P2/);
});
