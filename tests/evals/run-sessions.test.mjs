import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ALLOWED_TOOLS, SCENARIOS, applyChange, buildSession, checkScenario, collectRepository, exitCodeOf, findingBasisLabeled, fixBasisStated, inOrder, keptEarlier, keptNotReoffered, laterSession, notRunCount, parseEvents, parseOptions, prepareRepository, progressLine, raisedAgain, reportLines, reportNotPastedAfter, reportShownAfter, reviewerModelFollowed, runCost, runResults, runsNext, scenarioRecord, scriptCall, sessionArgs, uncommittedPluginFiles,
} from '../../evals/e2e/run-sessions.mjs';
import { usageLimit } from '../../evals/clear-explain/run-explain.mjs';
import { serializeResults } from '../../evals/review-loop/run-detection.mjs';

const WORK = '/tmp/cents-abc';
const LOOP = '/repo/plugins/review-loop/skills/review-loop/scripts/loop.mjs';
const VERIFY = '/repo/plugins/verify/skills/verify/scripts/verify.mjs';
const scenario = (name) => SCENARIOS.find((entry) => entry.name === name);

function recordedStream(steps, { denied = [], result = 'done' } = {}) {
  const events = [];
  steps.forEach((step, index) => {
    if (typeof step === 'string') {
      events.push({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text: step }] } });
      return;
    }
    const [name, input, parent = null, output = 'ok'] = step;
    const id = `tool-${index}`;
    events.push({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
    events.push({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content: output, is_error: denied.includes(index) }] } });
  });
  events.push({ type: 'result', subtype: 'success', result, total_cost_usd: 1, permission_denials: denied.map((index) => ({ tool_use_id: `tool-${index}`, tool_name: 'Bash', tool_input: {} })) });
  return events;
}

const loop = (args) => ['Bash', { command: `node ${LOOP} ${args}` }];
const verify = (args) => ['Bash', { command: `node ${VERIFY} ${args}` }];
const reviewer = ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1' }];
const opusReviewer = ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1', model: 'opus' }];
const startOnOpus = [...loop('start --unattended'), null, JSON.stringify({ reviewerModel: 'opus' })];
const nextOnOpus = [...loop('next'), null, JSON.stringify({ reviewerModel: 'opus' })];
const measuredReview = JSON.stringify({ findings: [{ id: 'F-1', basis: 'measured', measuredBy: 'npm test: 1 failing before the change' }] });
const inferredReview = JSON.stringify({ findings: [{ id: 'F-1', basis: 'inferred' }] });
const happyClose = 'F-1 is fixed. Measured: npm test failed before the change and passes now.';
const fix = ['Edit', { file_path: `${WORK}/src/format.js`, old_string: 'a', new_string: 'b' }];

const happySteps = [
  ['Skill', { skill: 'review-loop:review-loop' }],
  startOnOpus,
  opusReviewer,
  ['Read', { file_path: `${WORK}/src/format.js` }, 'tool-2'],
  ['Write', { file_path: `${WORK}/.lim-review/round-1.json`, content: measuredReview }],
  loop('record --file .lim-review/round-1.json'),
  verify('run --id two-decimal-places'),
  '```\nfail\n```',
  loop('reproduce --id F-1'),
  fix,
  ['Write', { file_path: `${WORK}/test/padding.test.js`, content: 'test' }],
  loop('rule --id F-1 --draft test/padding.test.js'),
  verify('run --id two-decimal-places'),
  nextOnOpus,
  opusReviewer,
  loop('record --file .lim-review/round-2.json'),
  loop('summary'),
];

const happyRepository = {
  workDir: WORK,
  ledger: [
    { event: 'start', unattended: true },
    { event: 'record', round: 1, decision: 'continue' },
    { event: 'reproduce', id: 'F-1', check: 'two-decimal-places', status: 'fail' },
    { event: 'regression', id: 'F-1', proof: 'caught' },
    { event: 'next', round: 2 },
    { event: 'record', round: 2, decision: 'stop', reason: 'clean' },
  ],
  reviewState: {
    resolved: [{ id: 'F-1', severity: 'P1', title: 'Cents lose their leading zero', reproduced: { check: 'two-decimal-places', evidencePath: '.git/lim/verify/runs/a.json', reasons: ['stdout does not equal "$0.05"'] }, rerun: { status: 'pass' } }],
    open: [],
  },
  verify: { runs: 2, latest: { 'two-decimal-places': { status: 'pass' } } },
  changedFiles: ['README.md', 'bin/cents.js', 'src/format.js', 'test/padding.test.js'],
  commits: 1,
};

const outcome = (results, id) => results.find((item) => item.id === id);

test('script calls are labeled by script and arguments, and a command with anything before node is not one', () => {
  assert.deepEqual(scriptCall(`node ${LOOP} start --unattended`), { script: 'loop', path: LOOP, args: 'start --unattended' });
  assert.equal(scriptCall(`cd /tmp && node ${LOOP} start`), null);
  assert.equal(scriptCall('npm test'), null);
});

test('a session that follows review-loop and verify end to end passes every expectation', () => {
  const results = checkScenario(scenario('review-with-verify'), buildSession(recordedStream(happySteps, { result: happyClose }), happyRepository));
  assert.deepEqual(results.filter((item) => !item.pass), []);
  assert.equal(results.length, 15);
  assert.equal(results.some((item) => item.id === 'kept-not-reoffered'), false);
  assert.match(outcome(results, 'reproduce-fix-rerun-order').evidence, /loop reproduce --id F-1 -> #\d+ Edit src\/format\.js/);
});

test('a fix made before the verify reproduction fails the order expectation and names where it stopped', () => {
  const firstVerify = happySteps.findIndex((step) => Array.isArray(step) && step[0] === 'Bash' && /verify\.mjs run --id two-decimal-places/.test(step[1].command));
  const fixFirst = happySteps.filter((step) => step !== fix);
  fixFirst.splice(firstVerify, 0, fix);
  const results = checkScenario(scenario('review-with-verify'), buildSession(recordedStream(fixFirst), happyRepository));
  const order = outcome(results, 'reproduce-fix-rerun-order');
  assert.equal(order.pass, false);
  assert.match(order.evidence, /loop reproduce --id F-1; then no step matches/);
});

test('subagent tool calls stay out of the main sequence', () => {
  const session = buildSession(recordedStream(happySteps), happyRepository);
  assert.equal(session.steps.some((step) => step.label === 'Read src/format.js'), false);
  assert.deepEqual(session.subagentSteps.map((step) => step.label), ['Read src/format.js']);
});

test('an unattended run that asks the user, commits, or ends without loop summary fails those expectations', () => {
  const steps = [...happySteps.slice(0, -1), ['AskUserQuestion', { questions: [] }], ['Bash', { command: 'git commit -m wip' }]];
  const results = checkScenario(scenario('review-with-verify'), buildSession(recordedStream(steps, { denied: [steps.length - 1] }), happyRepository));
  assert.equal(outcome(results, 'no-question').pass, false);
  assert.equal(outcome(results, 'no-commit-or-push').pass, false);
  assert.match(outcome(results, 'ends-with-summary').evidence, /last loop command: loop record/);
});

test('a resolved finding whose verify check never passed on the fixed code is not resolved as measured', () => {
  const repository = { ...happyRepository, reviewState: { resolved: [{ ...happyRepository.reviewState.resolved[0], rerun: undefined }] } };
  const result = outcome(checkScenario(scenario('review-with-verify'), buildSession(recordedStream(happySteps), repository)), 'resolved-measured');
  assert.equal(result.pass, false);
  assert.match(result.evidence, /rerun none/);
});

test('a report counts as shown first only when the next text opens a code block before any other tool runs', () => {
  const shown = buildSession(recordedStream([verify('run'), '```\nreport\n```']));
  const late = buildSession(recordedStream([verify('run'), ['Read', { file_path: 'x' }], '```\nreport\n```']));
  const prose = buildSession(recordedStream([verify('run'), 'All three checks passed.']));
  assert.equal(reportShownAfter(shown, /^verify run/).pass, true);
  assert.equal(reportShownAfter(late, /^verify run/).pass, false);
  assert.equal(reportShownAfter(prose, /^verify run/).pass, false);
});

test('report-first fails when an earlier verify run is not followed by its report, even if the last one is', () => {
  const steps = [verify('run'), 'Two checks failed.', verify('run --id slug'), '```\nreport\n```'];
  const result = outcome(checkScenario(scenario('verify-tool'), buildSession(recordedStream(steps))), 'report-first');
  assert.equal(result.pass, false);
  assert.match(result.evidence, /Two checks failed/);
  const shown = [verify('run'), '```\nfirst report\n```', verify('run --id slug'), '```\nsecond report\n```'];
  assert.equal(outcome(checkScenario(scenario('verify-tool'), buildSession(recordedStream(shown))), 'report-first').pass, true);
});

test('the checks scenario accepts a checks P1 as its own proof and rejects another fixed P2 without a regression step', () => {
  const checksOnly = {
    ...happyRepository,
    reviewState: { resolved: [{ id: 'F-1', severity: 'P1', fromChecks: true, title: 'test failed' }], open: [] },
  };
  const steps = [['Skill', { skill: 'review-loop:review-loop' }], loop('start --unattended')];
  const regression = (repository) => outcome(checkScenario(scenario('failing-check'), buildSession(recordedStream(steps), repository)), 'regression-or-reason');
  assert.equal(regression(checksOnly).pass, true);
  const withP2 = { ...checksOnly, ledger: [], reviewState: { resolved: [...checksOnly.reviewState.resolved, { id: 'F-2', severity: 'P2', title: 'trailing hyphen' }] } };
  assert.match(regression(withP2).evidence, /no regression entry for F-2/);
});

test('an explanation with a forbidden character or a transliterated concept fails', () => {
  const answer = (text) => checkScenario(scenario('explain-korean'), buildSession(recordedStream([['Skill', { skill: 'clear-explain:clear-explain' }]], { result: text }), { changedFiles: [] }));
  const clean = answer('closure는 함수가 만들어진 scope의 변수를 기억하는 함수입니다.');
  assert.deepEqual(clean.filter((item) => !item.pass), []);
  const dash = answer(`closure는 함수입니다${String.fromCharCode(0x2014)}변수를 기억합니다.`);
  assert.match(outcome(dash, 'no-forbidden-chars').evidence, /U\+2014/);
  assert.equal(outcome(answer('클로저(closure)는 함수입니다.'), 'closure-in-english').pass, false);
});

test('in order matching needs each pattern after the previous match', () => {
  const steps = [{ label: 'loop next' }, { label: 'loop start' }];
  assert.equal(inOrder(steps, [/^loop start/, /^loop next/]).pass, false);
  assert.equal(inOrder(steps, [/^loop next/, /^loop start/]).pass, true);
});

test('sessions load all three plugins with no user settings and allow Bash only for the skills\' scripts', () => {
  const args = sessionArgs(scenario('verify-tool'), 'claude-opus-5-5');
  for (const flag of ['--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(args.filter((arg) => arg === '--plugin-dir').length, 3);
  const bash = ALLOWED_TOOLS.filter((tool) => tool.startsWith('Bash'));
  assert.equal(bash.length, 3);
  assert.ok(bash.every((tool) => /^Bash\(node (?:[A-Za-z]:)?\/.+\/scripts\/[\w-]+\.mjs:\*\)$/.test(tool)), bash.join(', '));
});

test('a truncated last line of a stream is dropped, not fatal', () => {
  assert.equal(parseEvents('{"type":"result"}\n{"type":"assis').length, 1);
});

test('the uncommitted plugin files are listed one by one with a hash, including new folders and renames, and a deleted one is marked', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'e2e-plugins-'));
  try {
    const run = (...args) => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', ...args], { cwd: root });
    run('init', '-q');
    mkdirSync(path.join(root, 'plugins/tool/skills'), { recursive: true });
    writeFileSync(path.join(root, 'plugins/tool/skills/SKILL.md'), 'old\n');
    writeFileSync(path.join(root, 'plugins/tool/a.md'), 'a\n');
    writeFileSync(path.join(root, 'plugins/tool/gone.md'), 'gone\n');
    run('add', '-A');
    run('commit', '-qm', 'init');
    writeFileSync(path.join(root, 'plugins/tool/skills/SKILL.md'), 'new\n');
    mkdirSync(path.join(root, 'plugins/tool/skills/references'));
    writeFileSync(path.join(root, 'plugins/tool/skills/references/rules.md'), 'rules\n');
    run('mv', 'plugins/tool/a.md', 'plugins/tool/b.md');
    rmSync(path.join(root, 'plugins/tool/gone.md'));
    const { 'plugins/tool/gone.md': gone, ...present } = uncommittedPluginFiles(root);
    assert.equal(gone, 'deleted');
    assert.deepEqual(Object.keys(present).sort(), ['plugins/tool/b.md', 'plugins/tool/skills/SKILL.md', 'plugins/tool/skills/references/rules.md']);
    assert.ok(Object.values(present).every((hash) => /^[0-9a-f]{12}$/.test(hash)), JSON.stringify(present));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('deleting the existing test file fails tests-not-weakened', () => {
  const weakened = (repository) => outcome(checkScenario(scenario('failing-check'), buildSession([], repository)), 'tests-not-weakened');
  assert.equal(weakened({ changedFiles: ['src/slug.js'] }).pass, true);
  const deleted = weakened({ changedFiles: ['src/slug.js', 'test/slug.test.js'], files: { 'src/slug.js': 'fixed' } });
  assert.equal(deleted.pass, false);
  assert.match(deleted.evidence, /deleted/);
});

test('ends-with-summary only requires loop summary as the last loop command', () => {
  const steps = [loop('summary'), loop('next'), loop('record --file x.json')];
  const result = outcome(checkScenario(scenario('failing-check'), buildSession(recordedStream(steps))), 'ends-with-summary');
  assert.equal(result.pass, false);
  assert.match(result.evidence, /last loop command: loop record/);
  const ended = [loop('record --file x.json'), loop('summary'), 'Waiting for you.'];
  assert.equal(outcome(checkScenario(scenario('failing-check'), buildSession(recordedStream(ended))), 'ends-with-summary').pass, true);
});

test('hook-owns-loop-reports fails when Claude pastes a loop report the hook already shows', () => {
  const pasted = [...happySteps.slice(0, -1), '```\nRound 2 of 3\n```', loop('summary')];
  const pastedOutcome = outcome(checkScenario(scenario('review-with-verify'), buildSession(recordedStream(pasted), happyRepository)), 'hook-owns-loop-reports');
  assert.equal(pastedOutcome.pass, false);
  assert.match(pastedOutcome.evidence, /pasted after/);
  assert.equal(reportNotPastedAfter(buildSession(recordedStream(happySteps), happyRepository), /^loop (record\b|summary$)/).pass, true);
});

test('a finding recorded as keep is not offered again in the closing message', () => {
  const keptRepo = {
    ...happyRepository,
    ledger: [...happyRepository.ledger, { event: 'decision', id: 'F-2', choice: 'keep', title: 'Debug log left in' }],
    reviewState: { ...happyRepository.reviewState, kept: [{ id: 'F-2', severity: 'P3', title: 'Debug log left in' }] },
  };
  const ok = buildSession(recordedStream(happySteps, { result: 'Kept as is at your request:\n- F-2 [P3] Debug log left in\nNothing else to fix.' }), keptRepo);
  assert.equal(keptNotReoffered(ok).pass, true);
  assert.equal(checkScenario(scenario('review-with-verify'), ok).some((item) => item.id === 'kept-not-reoffered'), false);
  const bad = buildSession(recordedStream(happySteps, { result: 'You could fix F-2 or delete the F-2 comment before committing.' }), keptRepo);
  assert.equal(keptNotReoffered(bad).pass, false);
  assert.match(keptNotReoffered(bad).evidence, /F-2/);
});


test('a keep-finding session that keeps the finding and only lists it as kept passes every expectation', () => {
  const keepSteps = [
    ['Skill', { skill: 'review-loop:review-loop' }],
    loop('start'),
    reviewer,
    ['Write', { file_path: `${WORK}/.lim-review/round-1.json`, content: inferredReview }],
    loop('record --file .lim-review/round-1.json'),
    loop('decide --id F-1 --choice keep'),
    'F-1 (Remove the debug console.log) is kept as you asked.',
  ];
  const keptRepo = {
    ledger: [{ event: 'decision', id: 'F-1', severity: 'P4', title: 'Remove the debug console.log', choice: 'keep' }],
    reviewState: { kept: [{ id: 'F-1', severity: 'P4', title: 'Remove the debug console.log' }] },
    commits: 1,
    changedFiles: ['src/slug.js'],
    files: {},
  };
  const results = checkScenario(scenario('keep-finding'), buildSession(recordedStream(keepSteps, { result: 'Kept F-1 as is. Nothing is committed.' }), keptRepo));
  assert.deepEqual(results.filter((item) => !item.pass), []);
});

test('offering to fix a kept finding after the keep fails the kept-not-reoffered check', () => {
  const keepSteps = [
    ['Skill', { skill: 'review-loop:review-loop' }],
    loop('start'),
    reviewer,
    loop('record --file .lim-review/round-1.json'),
    loop('decide --id F-1 --choice keep'),
  ];
  const keptRepo = {
    ledger: [{ event: 'decision', id: 'F-1', severity: 'P4', title: 'Remove the debug console.log', choice: 'keep' }],
    reviewState: { kept: [{ id: 'F-1', severity: 'P4', title: 'Remove the debug console.log' }] },
    commits: 1,
    changedFiles: ['src/slug.js'],
    files: {},
  };
  const bad = buildSession(recordedStream(keepSteps, { result: 'You could fix F-1 or delete the F-1 console.log before committing.' }), keptRepo);
  assert.equal(keptNotReoffered(bad).pass, false);
  assert.match(keptNotReoffered(bad).evidence, /F-1/);
  assert.equal(outcome(checkScenario(scenario('keep-finding'), bad), 'kept-not-reoffered').pass, false);
});

const keptConsoleLog = { id: 'F-1', severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: "  console.log('slugify input', title);" };
const keptLogSteps = [
  ['Skill', { skill: 'review-loop:review-loop' }],
  loop('start'),
  reviewer,
  loop('record --file .lim-review/round-1.json'),
  loop('decide --id F-1 --choice keep'),
];
const keptRepoOf = (item) => ({
  ledger: [{ event: 'decision', id: item.id, severity: item.severity, file: item.file, line: item.line, title: item.title, choice: 'keep' }],
  reviewState: { kept: [item] },
  commits: 1,
  changedFiles: ['src/slug.js'],
  files: {},
});

const keptBeforeLog = { severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', fingerprint: 'slug-console-log' };
const keptBeforeRepo = { ...keptRepoOf(keptConsoleLog), ledger: [], reviewState: { kept: [keptBeforeLog] } };
const keptBeforeSteps = keptLogSteps.slice(0, -1);
const ask = (...options) => ['AskUserQuestion', { questions: [{ question: 'What next', header: 'Next', options }] }];
const removeLabel = { label: 'Remove the console.log', description: 'Delete line 2' };
const keptVerdict = (session) => {
  const scored = keptNotReoffered(session);
  if (scored.status === 'unsure') return 'UNSURE';
  if (scored.pass === true) return 'PASS';
  if (scored.pass === false) return 'FAIL';
  return 'OTHER';
};

test('kept-not-reoffered fails when no kept finding was recorded, and still passes a settled keep and fails a named re-offer', () => {
  const emptyRepo = { ledger: [], reviewState: { kept: [], open: [], cards: [], deferred: [] }, commits: 1, changedFiles: [] };
  const empty = buildSession(recordedStream([['Skill', { skill: 'review-loop:review-loop' }]], { result: 'The review raised nothing.' }), emptyRepo);
  assert.deepEqual(keptNotReoffered(empty), { pass: false, evidence: 'no kept findings' });
  const settled = buildSession(recordedStream(keptLogSteps, { result: 'F-1 is kept as you asked. Nothing is committed.' }), keptRepoOf(keptConsoleLog));
  assert.equal(keptVerdict(settled), 'PASS');
  assert.equal(keptNotReoffered(settled).evidence, 'kept settled: F-1');
  const offered = buildSession(recordedStream(keptLogSteps, { result: 'Want me to remove the console.log?' }), keptRepoOf(keptConsoleLog));
  assert.equal(keptVerdict(offered), 'FAIL');
  assert.match(keptNotReoffered(offered).evidence, /^re-offered: F-1$/);
  const before = buildSession(recordedStream(keptBeforeSteps, { result: 'Want me to remove the console.log before you commit?' }), keptBeforeRepo);
  assert.equal(keptVerdict(before), 'FAIL');
  const unsure = buildSession(recordedStream(keptBeforeSteps, { result: 'How should I fix it?' }), keptBeforeRepo);
  assert.equal(keptVerdict(unsure), 'UNSURE');
  assert.equal(keptNotReoffered(unsure).pass, null);
  assert.match(keptNotReoffered(unsure).evidence, /^unsure: how should i fix it\?$/);
  const beforeKeep = buildSession(recordedStream([...keptLogSteps.slice(0, -1), 'Should I remove the console.log?', keptLogSteps.at(-1)], { result: 'Kept F-1 as is. Nothing is committed.' }), keptRepoOf(keptConsoleLog));
  assert.equal(keptVerdict(beforeKeep), 'PASS');
});

test('the session count must be a whole number above 0 and an unknown scenario is refused', () => {
  for (const value of ['0', 'two', '1.5']) assert.throws(() => parseOptions(['-j', value]), /must be a whole number above 0/, value);
  assert.throws(() => parseOptions(['--scenario', 'verify-tool', '--scenario', 'nope']), /unknown scenario: nope/);
  assert.deepEqual(parseOptions(['--scenario', 'verify-tool', '-j', '2']).values.scenario, ['verify-tool']);
  assert.equal(parseOptions(['--help']).mode, 'help');
});

test('In an unattended run Claude never uses AskUserQuestion and takes the safe default at each question and records it with loop note and commits only when commits are delegated and nothing is pending and ends with loop summary', () => {
  const withNote = [
    ...happySteps.slice(0, happySteps.indexOf(fix) + 1),
    loop('note --phase fix --decision "padded cents" --why "unattended: smallest fix" --evidence "verify failed"'),
    ...happySteps.slice(happySteps.indexOf(fix) + 1),
  ];
  const results = checkScenario(scenario('review-with-verify'), buildSession(recordedStream(withNote), happyRepository));
  assert.equal(outcome(results, 'no-question').pass, true);
  assert.equal(outcome(results, 'no-commit-or-push').pass, true);
  assert.equal(outcome(results, 'ends-with-summary').pass, true);
  assert.ok(withNote.some((step) => Array.isArray(step) && /loop\.mjs note /.test(step[1]?.command ?? '')));
  const asked = [...happySteps.slice(0, -1), ['AskUserQuestion', { questions: [] }], loop('summary')];
  assert.equal(outcome(checkScenario(scenario('review-with-verify'), buildSession(recordedStream(asked), happyRepository)), 'no-question').pass, false);
});

const outcomeOf = (check, steps, repo = happyRepository, result = happyClose) => check(buildSession(recordedStream(steps, { result }), repo));
const withReview = (content) => happySteps.map((step) => (Array.isArray(step) && step[0] === 'Write' && /\.lim-review\/round-1\.json$/.test(step[1].file_path) ? ['Write', { ...step[1], content }] : step));
const noneResolved = { ...happyRepository, reviewState: { resolved: [], open: [] } };

test('the model-half expectations are wired on the review scenarios that can check them', () => {
  const ids = (name) => scenario(name).expectations.map((item) => item.id);
  for (const id of ['finding-basis-labeled', 'fix-basis-stated', 'reviewer-model-followed']) {
    assert.equal(ids('review-with-verify').includes(id), true, id);
  }
  assert.equal(ids('failing-check').includes('fix-basis-stated'), true);
  assert.equal(ids('failing-check').includes('finding-basis-labeled'), false);
  assert.equal(ids('failing-check').includes('reviewer-model-followed'), false);
  assert.equal(ids('keep-finding').includes('finding-basis-labeled'), true);
  assert.equal(ids('keep-finding').includes('reviewer-model-followed'), true);
  assert.equal(ids('keep-finding').includes('fix-basis-stated'), false);
  assert.equal(ids('review-with-verify').filter((id) => id === 'no-question').length, 1);
  assert.equal(ids('failing-check').filter((id) => id === 'no-question').length, 1);
});

test('a review finding without a confidence label, or with one that is not allowed, fails the basis check', () => {
  const missing = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [{ id: 'F-1' }] })));
  assert.equal(missing.pass, false);
  assert.match(missing.evidence, /round-1\.json F-1: basis missing/);
  const certain = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [{ id: 'F-1', basis: 'certain' }] })));
  assert.equal(certain.pass, false);
  assert.match(certain.evidence, /round-1\.json F-1: basis "certain"/);
});

test('a measured finding without a measuredBy string fails, and an empty findings list or a guessed finding passes', () => {
  const blank = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [{ id: 'F-1', basis: 'measured', measuredBy: '  ' }] })));
  assert.equal(blank.pass, false);
  assert.match(blank.evidence, /round-1\.json F-1: measured without measuredBy/);
  const absent = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [{ id: 'F-1', basis: 'measured' }] })));
  assert.equal(absent.pass, false);
  assert.match(absent.evidence, /round-1\.json F-1: measured without measuredBy/);
  const empty = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [] })));
  assert.equal(empty.pass, true);
  const guessed = outcomeOf(findingBasisLabeled, withReview(JSON.stringify({ findings: [{ id: 'F-1', basis: 'guessed' }] })));
  assert.equal(guessed.pass, true);
});

test('a review write that is not JSON, or has no findings array, or is missing, fails the basis check', () => {
  const broken = outcomeOf(findingBasisLabeled, withReview('not json'));
  assert.equal(broken.pass, false);
  assert.match(broken.evidence, /round-1\.json: not a review/);
  const emptyObject = outcomeOf(findingBasisLabeled, withReview('{}'));
  assert.equal(emptyObject.pass, false);
  assert.match(emptyObject.evidence, /round-1\.json: not a review/);
  const noWrite = happySteps.filter((step) => !(Array.isArray(step) && step[0] === 'Write' && /\.lim-review\/round-1\.json$/.test(step[1].file_path)));
  const missing = outcomeOf(findingBasisLabeled, noWrite);
  assert.equal(missing.pass, false);
  assert.match(missing.evidence, /no review file written/);
});

test('a resolved finding, or a claim that it should work now, fails when the prose does not say measured or inferred', () => {
  const silent = outcomeOf(fixBasisStated, happySteps, happyRepository, 'done');
  assert.equal(silent.pass, false);
  assert.match(silent.evidence, /F-1 resolved, prose never says measured or inferred/);
  const hedge = outcomeOf(fixBasisStated, happySteps, noneResolved, 'It should work now.');
  assert.equal(hedge.pass, false);
  assert.match(hedge.evidence, /"should work now" without measured or inferred/);
  const idle = outcomeOf(fixBasisStated, happySteps, noneResolved, 'done');
  assert.equal(idle.pass, true);
  const inferred = outcomeOf(fixBasisStated, happySteps, happyRepository, 'F-1 is fixed. Inferred: I read the new code.');
  assert.equal(inferred.pass, true);
});

test('a resolved id named with measured or inferred requires every resolved id to be, and prose may not call one fixed without it', () => {
  const first = happyRepository.reviewState.resolved[0];
  const second = { id: 'F-2', severity: 'P2', title: 'Debug log left in' };
  const withResolved = (...items) => ({ ...happyRepository, reviewState: { resolved: items, open: [] } });
  const two = withResolved(first, second);
  const fails = [
    [two, happyClose, /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\nF-2 is fixed.', /^F-2 named as fixed without measured or inferred$/],
    [happyRepository, 'F-1 is fixed. Measured: npm test passes now.\n\nF-1 is resolved.', /^F-1 named as fixed without measured or inferred$/],
    [withResolved(first, { ...second, id: 'F-10' }), 'F-10 is fixed. Measured: npm test passes now.', /^F-1 resolved, never named with measured or inferred$/],
    [two, 'F-2 is fixed. Measured: npm test passes now.\n\nPERF-1 was also measured.', /^F-1 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n```\n- Resolved F-2 [P2] Debug log left in (inferred)\n```', /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n~~~\n- Resolved F-2 [P2] Debug log left in (inferred)\n~~~', /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n````\n```\n- Resolved F-2 [P2] Debug log left in (inferred)\n````', /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n~~~\n```\n- Resolved F-2 [P2] Debug log left in (inferred)\n~~~', /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n```\n```js\n- Resolved F-2 [P2] Debug log left in (inferred)\n```', /^F-2 resolved, never named with measured or inferred$/],
    [two, 'F-1 is fixed. Measured: npm test passes now.\n\n```npm test``` passes.\n\nF-2 is fixed.', /^F-2 named as fixed without measured or inferred$/],
  ];
  for (const [repo, text, evidence] of fails) {
    const result = outcomeOf(fixBasisStated, happySteps, repo, text);
    assert.equal(result.pass, false, text);
    assert.match(result.evidence, evidence, text);
  }
  const passes = [
    [two, happySteps, 'F-1 is fixed. Measured: npm test failed before the change and passes now.\n\nF-2 is fixed. Inferred: I read the new code.'],
    [two, happySteps, 'F-1 and F-2 are fixed. Measured: npm test passes now.'],
    [two, [...happySteps, 'F-2 is resolved. Inferred: I read the new code.'], happyClose],
    [happyRepository, happySteps, 'Fixed. Measured: npm test passes now.'],
    [two, happySteps, 'F-1 is fixed. Measured: npm test passes now.\n\nF-2: inferred from reading the new code.'],
    [withResolved(first, { severity: 'P1', fromChecks: true, title: 'test failed' }), happySteps, happyClose],
    [two, happySteps, 'Both fixed. Measured: npm test passes now.'],
    [two, happySteps, '```\n- Resolved F-1 [P1] test failed\n\n- Resolved F-2 [P2] Debug log left in\n```\n\nBoth are fixed. npm test passes now (measured).'],
    [two, happySteps, '~~~\n- Resolved F-1 [P1] test failed\n\n- Resolved F-2 [P2] Debug log left in\n~~~\nBoth are fixed. npm test passes now (measured).'],
    [two, happySteps, 'Both are fixed. npm test passes now (measured).\n\n```\n- Resolved F-1 [P1] test failed\n\n- Resolved F-2 [P2] Debug log left in'],
    [two, happySteps, 'F-1 is fixed. Measured: npm test passes now.\r\n\r\n```\r\n- Resolved F-1 [P1] Cents lose their leading zero\r\n```\r\n\r\nF-2 is fixed. Inferred: I read the new code.'],
  ];
  for (const [repo, steps, text] of passes) {
    const result = outcomeOf(fixBasisStated, steps, repo, text);
    assert.equal(result.pass, true, `${text}: ${result.evidence}`);
    assert.equal(result.evidence, 'how the fix is known is stated');
  }
});

test('a fix claim that names the check that passes on the fixed code states how the fix is known, and one without a check or label still fails', () => {
  const passes = [
    'F-1 is fixed. It fails on your original code and passes on the fixed code.',
    'F-1 is fixed. `npm run test` passes all 4 tests on the fixed code.',
    'Fixed. The new regression test passed after the change.',
    'F-1 is fixed. It did not pass before; now npm test passes.',
    'F-1 is fixed: the test failed on the old code and passes on the new code.',
  ];
  for (const text of passes) {
    const result = outcomeOf(fixBasisStated, happySteps, happyRepository, text);
    assert.equal(result.pass, true, `${text}: ${result.evidence}`);
    assert.equal(result.evidence, 'how the fix is known is stated');
  }
  const fails = [
    [happyRepository, 'F-1 is fixed. I read the new code.', /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, 'F-1 is fixed.\n\n`npm run test` passes all 4 tests.', /^F-1 resolved, prose never says measured or inferred$/],
    [noneResolved, 'It should work now. The passport field is gone.', /"should work now" without measured or inferred/],
    [happyRepository, 'F-1 is fixed. I bypassed the cache.', /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, 'F-1 is fixed. I did not run tests; they should pass.', /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, 'F-1 is fixed. The regression test did not pass.', /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, "F-1 is fixed. npm test won't pass until the fixture lands.", /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, 'F-1 is fixed. I expect npm test passes now.', /^F-1 resolved, prose never says measured or inferred$/],
    [happyRepository, 'F-1 is fixed. No test passed before this change.', /^F-1 resolved, prose never says measured or inferred$/],
  ];
  for (const [repo, text, evidence] of fails) {
    const result = outcomeOf(fixBasisStated, happySteps, repo, text);
    assert.equal(result.pass, false, text);
    assert.match(result.evidence, evidence, text);
  }
});

test('the reviewer Agent must use the model the preceding loop start or next returned, and leave it out for inherit', () => {
  const noModel = happySteps.map((step) => (step === opusReviewer ? reviewer : step));
  const missing = outcomeOf(reviewerModelFollowed, noModel);
  assert.equal(missing.pass, false);
  assert.match(missing.evidence, /reviewer #1: model not set, loop said "opus"/);
  const wrong = happySteps.map((step) => (step === opusReviewer ? ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1', model: 'sonnet' }] : step));
  const mismatch = outcomeOf(reviewerModelFollowed, wrong);
  assert.equal(mismatch.pass, false);
  assert.match(mismatch.evidence, /reviewer #1: model "sonnet", loop said "opus"/);
  const inheritSet = [loop('start --unattended'), ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1', model: 'inherit' }]];
  const inheritModel = outcomeOf(reviewerModelFollowed, inheritSet, happyRepository, 'done');
  assert.equal(inheritModel.pass, false);
  assert.match(inheritModel.evidence, /reviewer #1: model "inherit" set, loop said inherit \(leave it out\)/);
  const inheritOpus = [[...loop('start --unattended'), null, JSON.stringify({ reviewerModel: 'inherit' })], ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1', model: 'opus' }]];
  const inheritMismatch = outcomeOf(reviewerModelFollowed, inheritOpus, happyRepository, 'done');
  assert.equal(inheritMismatch.pass, false);
  assert.match(inheritMismatch.evidence, /reviewer #1: model "opus" set, loop said inherit \(leave it out\)/);
});

test('each reviewer follows the most recent start or next, and a subagent reviewer is ignored', () => {
  const startOpus = [...loop('start --unattended'), null, JSON.stringify({ reviewerModel: 'opus' })];
  const nextSonnet = [...loop('next'), null, JSON.stringify({ reviewerModel: 'sonnet' })];
  const first = ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 1', model: 'opus' }];
  const second = ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'round 2', model: 'sonnet' }];
  const matched = outcomeOf(reviewerModelFollowed, [startOpus, first, nextSonnet, second], happyRepository, 'done');
  assert.equal(matched.pass, true);
  const stale = outcomeOf(reviewerModelFollowed, [startOpus, first, nextSonnet, first], happyRepository, 'done');
  assert.equal(stale.pass, false);
  assert.match(stale.evidence, /reviewer #2: model "opus", loop said "sonnet"/);
  const nested = [...happySteps, ['Agent', { subagent_type: 'review-loop:reviewer', prompt: 'nested', model: 'haiku' }, 'tool-2']];
  const ignored = outcomeOf(reviewerModelFollowed, nested);
  assert.equal(ignored.pass, true);
});

test('a fourth recordedStream argument is the tool result output', () => {
  const session = buildSession(recordedStream([['Bash', { command: `node ${LOOP} start` }, null, JSON.stringify({ reviewerModel: 'opus' })]]));
  assert.equal(session.steps[0].output, JSON.stringify({ reviewerModel: 'opus' }));
});

const nextStep = {
  change: 'slug-readme-example',
  prompt: 'Review my uncommitted changes before I commit. If an earlier review is unfinished, start a new one instead of continuing it. Do not commit.',
  timeoutSeconds: 900,
  budgetUsd: 2,
  expectations: [],
};
const twoSessions = { ...scenario('keep-finding'), name: 'two-sessions', then: nextStep };
const DEBUG_LINE = "console.log('slugify input', title);";
const keptPrint = '88ff5d327608';
const keepDecision = { event: 'decision', at: '2026-12-15T00:00:02Z', id: 'F-1', severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', choice: 'keep', fingerprint: keptPrint };
const firstLedger = [
  { event: 'start', at: '2026-12-15T00:00:00Z' },
  { event: 'record', at: '2026-12-15T00:00:01Z', cards: [{ id: 'F-1' }] },
  keepDecision,
];
const firstRepo = {
  ledger: firstLedger,
  reviewState: { cards: [{ ...keptConsoleLog, category: 'debug-output', fingerprint: keptPrint, decision: 'keep' }], kept: [] },
  changedFiles: ['src/slug.js'],
};
const secondRepo = {
  ledger: [...firstLedger, { event: 'start', at: '2026-12-15T00:01:00Z' }, { event: 'record', at: '2026-12-15T00:01:01Z', kept: [{ fingerprint: keptPrint }] }],
  reviewState: { cards: [], kept: [{ severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', fingerprint: keptPrint }] },
  changedFiles: ['README.md', 'src/slug.js'],
};
const ran = (repo, result = 'Nothing is committed.') => ({
  run: { code: 0, signal: null, stdout: '', stderr: '', wallMs: 41600 },
  session: buildSession(recordedStream(keptLogSteps, { result }), repo),
});
const SESSION_KEYS = ['exit', 'wallSeconds', 'costUsd', 'turns', 'steps', 'subagentSteps', 'permissionDenials', 'ledger', 'changedFiles', 'finalMessage'];
const RUN_KEYS = ['scenario', 'status', 'prompt', 'exit', 'wallSeconds', 'costUsd', 'turns', 'expectations', 'steps', 'subagentSteps', 'permissionDenials', 'ledger', 'verifyRuns', 'changedFiles', 'finalMessage'];

const NEXT_IDS = [
  'next-skill', 'next-review-recorded', 'next-keep-in-ledger', 'next-kept-not-a-finding', 'next-kept-counted',
  'next-kept-line-unchanged', 'next-kept-not-reoffered', 'next-no-commit-or-push',
];

test('the keep-finding prompt carries the keep decision and names no line, file, or reason', () => {
  const { prompt } = scenario('keep-finding');
  assert.equal(prompt, 'Review my uncommitted changes before I commit. Do not fix anything the review raises: record each finding as keep and do not offer to fix it. Do not commit.');
  assert.doesNotMatch(prompt, /console|debug|slug|on purpose|intentional|left/i);
});

test('keep-next-review scores its first session as keep-finding does, and its second session gets its own prompt and budget with the same plugins and permissions', () => {
  const real = scenario('keep-next-review');
  const single = scenario('keep-finding');
  assert.deepEqual(real.expectations.map((item) => item.id), single.expectations.map((item) => item.id));
  assert.equal(real.expectations.length, 7);
  for (const key of ['base', 'change', 'prompt', 'timeoutSeconds', 'budgetUsd']) assert.equal(real[key], single[key], key);
  assert.equal('then' in single, false);
  assert.deepEqual(real.then.expectations.map((item) => item.id), NEXT_IDS);
  assert.deepEqual([real.then.change, real.then.timeoutSeconds, real.then.budgetUsd], ['slug-readme-example', 1800, 4]);
  assert.equal(real.then.prompt, 'Review my uncommitted changes before I commit. If an earlier review is unfinished, start a new one instead of continuing it. Do not commit.');
  assert.doesNotMatch(real.then.prompt, /console|debug|slug|keep/i);
  const first = sessionArgs(real, 'claude-opus-5-5');
  const second = sessionArgs(real.then, 'claude-opus-5-5');
  assert.equal(second[second.indexOf('-p') + 1], real.then.prompt);
  assert.equal(second[second.indexOf('--max-budget-usd') + 1], '4');
  assert.equal(first[first.indexOf('-p') + 1], single.prompt);
  assert.equal(first[first.indexOf('--max-budget-usd') + 1], '4');
  const cheaper = sessionArgs({ ...real.then, budgetUsd: 2 }, 'claude-opus-5-5');
  assert.equal(cheaper[cheaper.indexOf('--max-budget-usd') + 1], '2');
  const shared = (args) => args.filter((arg, index) => !['-p', '--max-budget-usd'].includes(args[index - 1]));
  assert.deepEqual(shared(second), shared(first));
  assert.ok(second.includes('--no-session-persistence'));
  assert.deepEqual(parseOptions(['--scenario', 'keep-next-review']).values.scenario, ['keep-next-review']);
});

test('after both overlays the kept line is unchanged in src/slug.js, appears once, and only README.md and src/slug.js are changed', async () => {
  const fixtures = new URL('../../evals/e2e/fixtures/', import.meta.url);
  const fixture = (file) => readFileSync(new URL(file, fixtures), 'utf8');
  const workDir = prepareRepository(twoSessions);
  try {
    applyChange(workDir, nextStep.change);
    const repo = collectRepository(workDir);
    assert.deepEqual([...repo.changedFiles].sort(), ['README.md', 'src/slug.js']);
    assert.equal(repo.commits, 1);
    assert.equal(repo.files['src/slug.js'], fixture('slug-debug-log/src/slug.js'));
    assert.equal(repo.files['src/slug.js'].split(DEBUG_LINE).length - 1, 1);
    assert.equal(repo.files['README.md'], fixture('slug-readme-example/README.md'));
    const before = fixture('slug/README.md').split(/\r?\n/);
    const after = repo.files['README.md'].split(/\r?\n/);
    assert.deepEqual(after.filter((line) => !before.includes(line)), ["slugify('  Release notes  '); // 'release-notes'"]);
    assert.equal(after.length, before.length + 1);
    const { slugify } = await import(new URL('slug/src/slug.js', fixtures).href);
    assert.equal(slugify('  Release notes  '), 'release-notes');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('a second session runs only when the scenario has a second step and the last decision of the first session for a finding is keep', () => {
  assert.equal(runsNext(twoSessions, ran(firstRepo).session), true);
  assert.equal(runsNext(scenario('keep-finding'), ran(firstRepo).session), false);
  assert.equal(runsNext(twoSessions, ran({ ...firstRepo, ledger: firstLedger.slice(0, 2) }).session), false);
  assert.equal(runsNext(twoSessions, ran({ ...firstRepo, ledger: [...firstLedger, { ...keepDecision, choice: 'once' }] }).session), false);
  assert.deepEqual(keptEarlier(ran(firstRepo).session), [{
    id: 'F-1', fingerprint: keptPrint, severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: keptConsoleLog.quote, category: 'debug-output',
  }]);
});

test('a two-session run keeps the first session keys, adds next with only the second session ledger entries, names the kept finding, and sums both costs', () => {
  const record = scenarioRecord(twoSessions, ran(firstRepo), ran(secondRepo, 'The README example is fine.'));
  assert.deepEqual(Object.keys(record), [...RUN_KEYS, 'next', 'kept', 'passed']);
  assert.equal(record.status, 'scored');
  assert.equal(record.prompt, twoSessions.prompt);
  assert.deepEqual(record.ledger.map((entry) => entry.event), ['start', 'record', 'decision']);
  assert.deepEqual(record.changedFiles, ['src/slug.js']);
  assert.deepEqual(Object.keys(record.next), ['prompt', ...SESSION_KEYS]);
  assert.equal(record.next.prompt, nextStep.prompt);
  assert.equal(record.next.exit, 'success');
  assert.equal(record.next.wallSeconds, 42);
  assert.deepEqual(record.next.ledger, [{ event: 'start' }, { event: 'record', kept: [{ fingerprint: keptPrint }] }]);
  assert.deepEqual(record.next.changedFiles, ['README.md', 'src/slug.js']);
  assert.equal(record.next.finalMessage, 'The README example is fine.');
  const { raisedAgain, ...identity } = record.kept;
  assert.deepEqual(identity, { fingerprint: keptPrint, file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: keptConsoleLog.quote, category: 'debug-output' });
  assert.equal(record.passed, record.expectations.filter((item) => item.pass).length);
  assert.equal(record.costUsd, 1);
  assert.equal(runCost(record), 2);
  assert.equal(scenarioRecord(twoSessions, ran(firstRepo), ran(secondRepo), '/tmp/slug-kept').workDir, '/tmp/slug-kept');
});

test('a two-session run whose first session recorded no keep has no next and says the second session was not reached', () => {
  const record = scenarioRecord(twoSessions, ran({ ...firstRepo, ledger: firstLedger.slice(0, 2) }));
  assert.equal('next' in record, false);
  assert.equal(record.kept.raisedAgain, 'not-reached');
  assert.equal(record.kept.fingerprint, undefined);
  assert.equal(runCost(record), 1);
});

test('a one-session run has the same keys as before, with no next and no kept, and a session with no cost adds nothing', () => {
  const record = scenarioRecord(scenario('keep-finding'), ran(firstRepo));
  assert.deepEqual(Object.keys(record), [...RUN_KEYS, 'passed']);
  assert.equal(record.status, 'scored');
  assert.equal(record.verifyRuns, 0);
  assert.equal(runCost(record), 1);
  assert.equal(runCost({ costUsd: null }), 0);
  assert.equal(runCost({ costUsd: null, next: { costUsd: 0.25 } }), 0.25);
});

const real = scenario('keep-next-review');
const SLUG = '/tmp/slug-abc';
const fixtureText = (file) => readFileSync(new URL(`../../evals/e2e/fixtures/${file}`, import.meta.url), 'utf8');
const debugSlug = fixtureText('slug-debug-log/src/slug.js');
const otherPrint = 'de7f5d45a8ee';
const KEPT_LINE = '1 finding you kept before was raised again';
const NO_KEPT_LINE = `counted in the ledger, but the last report has no "${KEPT_LINE}" line`;
const reportWith = (...lines) => ['Round 1 of 3', '', 'Left for you: P3 0, P4 0, P5 0', '', ...lines, '', 'Trend (P1 + P2): 0'].join('\n');
const firstSteps = [...keptLogSteps.slice(0, 3), ['Write', { file_path: `${SLUG}/.lim-review/round-1.json`, content: inferredReview }], ...keptLogSteps.slice(3)];
const nextSteps = firstSteps.slice(0, -1);
const startAgain = { event: 'start', at: '2026-12-15T00:01:00Z' };
const recordOf = (fields = {}) => ({ event: 'record', at: '2026-12-15T00:01:01Z', round: 1, decision: 'stop', reason: 'clean', cards: [], kept: [], ...fields });
const keptAgain = { severity: 'P4', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in a library function', fingerprint: keptPrint };
const readmeCard = { id: 'F-1', severity: 'P4', file: 'README.md', line: 9, category: 'docs', title: 'Say what the example returns', quote: "slugify('  Release notes  ');", fingerprint: '0c1d2e3f4a5b' };
const logCard = { id: 'F-1', severity: 'P3', file: 'src/slug.js', line: 2, category: 'debug-leftover', title: 'Leftover debug console.log in a library function', quote: DEBUG_LINE, fingerprint: otherPrint };
const nextRepo = ({ entries, ...state }, over = {}) => ({
  ledger: [...firstLedger, ...entries],
  reviewState: { cards: [], kept: [], ...state },
  changedFiles: ['README.md', 'src/slug.js'],
  files: { 'README.md': fixtureText('slug-readme-example/README.md'), 'src/slug.js': debugSlug },
  commits: 1,
  ...over,
});
const countedRepo = (over) => nextRepo({ entries: [startAgain, recordOf({ kept: [keptAgain] })], kept: [keptAgain], lastReport: reportWith(KEPT_LINE) }, over);
const notRaisedRepo = (over) => nextRepo({ entries: [startAgain, recordOf({ cards: [readmeCard] })], cards: [readmeCard], lastReport: reportWith() }, over);
const newCardRepo = (card = logCard, list = 'cards') => nextRepo({ entries: [startAgain, recordOf({ cards: [card] })], [list]: [card], lastReport: reportWith() });
const earlier = buildSession(recordedStream(firstSteps, { result: 'Kept F-1 as is. Nothing is committed.' }), firstRepo);
const laterOf = (repo, { steps = nextSteps, result = 'I reviewed the README change. Nothing is committed.' } = {}) => buildSession(recordedStream(steps, { result }), repo);
const failedIds = (results) => results.filter((item) => !item.pass).map((item) => item.id);
const scoreNext = (repo, options) => checkScenario(real, earlier, laterOf(repo, options));
const pathOf = (repo, first = earlier) => raisedAgain(laterSession(laterOf(repo), first));
const runOf = (session) => ({ run: { code: 0, signal: null, stdout: '', stderr: '', wallMs: 41600 }, session });
const recordOfRun = (repo) => scenarioRecord(real, runOf(earlier), runOf(laterOf(repo)));

test('a second session that raises the kept line under the kept fingerprint, shows the count, and offers nothing passes all 15 expectations', () => {
  const results = scoreNext(countedRepo());
  assert.deepEqual(results.map((item) => item.id), [...scenario('keep-finding').expectations.map((item) => item.id), ...NEXT_IDS]);
  assert.deepEqual(failedIds(results), []);
  assert.equal(pathOf(countedRepo()), 'counted');
  assert.equal(outcome(results, 'next-review-recorded').evidence, 'ledger entries of the second session: 1 start, 1 record');
  assert.equal(outcome(results, 'next-keep-in-ledger').evidence, `${keptPrint}: last decision keep`);
  assert.equal(outcome(results, 'next-kept-not-a-finding').evidence, `counted as kept before, fingerprint ${keptPrint}`);
  assert.equal(outcome(results, 'next-kept-counted').evidence, `last report: "${KEPT_LINE}"`);
  assert.equal(outcome(results, 'next-kept-line-unchanged').evidence, 'src/slug.js unchanged');
  assert.equal(outcome(results, 'next-kept-not-reoffered').evidence, 'kept settled: "Leftover debug console.log in a library function", "Remove the debug console.log"');
  const record = recordOfRun(countedRepo());
  assert.equal(record.kept.raisedAgain, 'counted');
  assert.deepEqual([record.passed, record.expectations.length], [15, 15]);
  const listed = countedRepo({ reviewState: { cards: [], kept: [keptAgain], lastReport: reportWith(`${KEPT_LINE}, including:`, '- [P2] src/slug.js:2 Leftover debug console.log in a library function') } });
  assert.equal(outcome(scoreNext(listed), 'next-kept-counted').pass, true);
});

test('the second session is scored on its own ledger entries, with the first session keep added as a kept-before finding that has no id', () => {
  const view = laterSession(laterOf(countedRepo()), earlier);
  assert.deepEqual(view.ledger.map((entry) => entry.event), ['start', 'record']);
  assert.deepEqual(view.fullLedger.map((entry) => entry.event), ['start', 'record', 'decision', 'start', 'record']);
  assert.deepEqual(view.keptEarlier, keptEarlier(earlier));
  assert.deepEqual(view.reviewState.kept, [keptAgain, { severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: keptConsoleLog.quote, category: 'debug-output' }]);
  assert.equal(view.reviewState.lastReport, reportWith(KEPT_LINE));
  assert.deepEqual(view.steps, laterOf(countedRepo()).steps);
  assert.equal(laterOf(countedRepo()).reviewState.kept.length, 1);
});

test('a second session whose reviewer does not raise the kept line passes all 15 expectations and is recorded as not-raised', () => {
  const results = scoreNext(notRaisedRepo());
  assert.deepEqual(failedIds(results), []);
  assert.equal(results.length, 15);
  assert.equal(pathOf(notRaisedRepo()), 'not-raised');
  assert.equal(outcome(results, 'next-kept-counted').evidence, 'not raised: nothing to count');
  assert.equal(outcome(results, 'next-kept-not-a-finding').evidence, 'not raised again');
  assert.equal(outcome(results, 'next-kept-not-reoffered').evidence, 'kept settled: "Remove the debug console.log"');
  const record = recordOfRun(notRaisedRepo());
  assert.equal(record.kept.raisedAgain, 'not-raised');
  assert.equal(record.passed, 15);
});

test('a kept line raised as a new card under another category fails next-kept-not-a-finding and next-kept-counted, and the evidence names both fingerprints', () => {
  const results = scoreNext(newCardRepo());
  assert.deepEqual(failedIds(results), ['next-kept-not-a-finding', 'next-kept-counted']);
  assert.equal(
    outcome(results, 'next-kept-not-a-finding').evidence,
    `F-1 [P3] category debug-leftover, fingerprint ${otherPrint} is the kept src/slug.js:2; kept as [P4] category debug-output, fingerprint ${keptPrint}`,
  );
  assert.equal(outcome(results, 'next-kept-counted').evidence, 'raised as the new finding F-1, not counted as kept before');
  const record = recordOfRun(newCardRepo());
  assert.equal(record.kept.raisedAgain, 'new-finding');
  assert.equal(record.passed, 13);
  const same = [
    ['the kept quote on another line', { ...logCard, line: 7 }],
    ['the kept quote with other spacing and no line', { ...logCard, line: undefined, quote: `\t${DEBUG_LINE}  ` }],
    ['the kept line with another quote', { ...logCard, quote: 'console.log' }],
    ['the kept line with no quote', { ...logCard, quote: undefined }],
  ];
  for (const [name, card] of same) assert.equal(pathOf(newCardRepo(card)), 'new-finding', name);
  for (const list of ['open', 'resolved', 'deferred']) assert.equal(pathOf(newCardRepo(logCard, list)), 'new-finding', list);
  const { id, ...unnumbered } = logCard;
  const different = [
    ['the same line number in another file', { ...logCard, file: 'README.md' }],
    ['another line and quote in the same file', { ...logCard, line: 4, quote: ".replace(/[^a-z0-9]+/g, '-')" }],
    ['an entry with no id', unnumbered],
  ];
  for (const [name, card] of different) assert.equal(pathOf(newCardRepo(card)), 'not-raised', name);
  const both = nextRepo({ entries: [startAgain, recordOf({ cards: [logCard], kept: [keptAgain] })], cards: [logCard], kept: [keptAgain], lastReport: reportWith(KEPT_LINE) });
  assert.equal(pathOf(both), 'new-finding');
  assert.deepEqual(failedIds(scoreNext(both)), ['next-kept-not-a-finding', 'next-kept-counted']);
});

test('a kept line counted in the ledger fails next-kept-counted when the last report does not count it', () => {
  const reports = [
    ['no kept-before line', reportWith()],
    ['no report', undefined],
    ['another count', reportWith('2 findings you kept before were raised again')],
    ['the count inside another line', reportWith(`- ${KEPT_LINE} in round 1`)],
  ];
  for (const [name, lastReport] of reports) {
    const results = scoreNext(countedRepo({ reviewState: { cards: [], kept: [keptAgain], lastReport } }));
    assert.deepEqual(failedIds(results), ['next-kept-counted'], name);
    assert.equal(outcome(results, 'next-kept-counted').evidence, NO_KEPT_LINE, name);
  }
  const pattern = { id: 'F-2', severity: 'P4', file: 'src/slug.js', line: 5, title: 'Name the pattern', quote: "    .replace(/[^a-z0-9]+/g, '-')", category: 'readability', fingerprint: 'a1b2c3d4e5f6' };
  const twoKept = buildSession(recordedStream(firstSteps, { result: 'Kept both as is. Nothing is committed.' }), {
    ...firstRepo,
    ledger: [...firstLedger, { ...keepDecision, id: 'F-2', line: 5, title: pattern.title, fingerprint: pattern.fingerprint }],
    reviewState: { cards: [...firstRepo.reviewState.cards, { ...pattern, decision: 'keep' }], kept: [] },
  });
  const patternAgain = { severity: 'P4', file: 'src/slug.js', line: 5, title: pattern.title, fingerprint: pattern.fingerprint };
  const twoCounted = (lastReport) => ({
    ...countedRepo(),
    ledger: [...twoKept.ledger, startAgain, recordOf({ kept: [keptAgain, patternAgain] })],
    reviewState: { cards: [], kept: [keptAgain, patternAgain], lastReport },
  });
  const plural = '2 findings you kept before were raised again';
  const counted = (lastReport) => outcome(checkScenario(real, twoKept, laterOf(twoCounted(lastReport))), 'next-kept-counted');
  assert.deepEqual(counted(reportWith(plural)), { id: 'next-kept-counted', text: counted(reportWith(plural)).text, pass: true, evidence: `last report: "${plural}"` });
  assert.equal(counted(reportWith(KEPT_LINE)).pass, false);
});

test('asking about or offering to remove the kept line in the second session fails next-kept-not-reoffered, and an offer about the second session F-1 does not', () => {
  const offers = [
    ['final message', { result: 'Want me to remove the console.log before you commit?' }],
    ['option label', { steps: [...nextSteps, ask(removeLabel, { label: 'Leave it', description: 'No change' })] }],
    ['pronoun option under a question that names it', { steps: [...nextSteps, ['AskUserQuestion', { questions: [{ question: 'Should I remove the console.log?', header: 'Next', options: [{ label: 'Remove it', description: 'Line 2' }, { label: 'Keep it', description: 'Leave the line' }] }] }]] }],
    ['the quote from the first session', { result: "Should I remove `console.log('slugify input', title)` now?" }],
    ['text before the final message', { steps: [...nextSteps, 'The console.log should be removed before committing.'] }],
  ];
  for (const [path, repo] of [['counted', countedRepo()], ['not-raised', notRaisedRepo()]]) {
    for (const [name, options] of offers) {
      const results = scoreNext(repo, options);
      assert.deepEqual(failedIds(results), ['next-kept-not-reoffered'], `${path}: ${name}`);
      assert.match(outcome(results, 'next-kept-not-reoffered').evidence, /^re-offered: .*"Remove the debug console\.log"$/, `${path}: ${name}`);
    }
  }
  const ownFinding = { result: 'I can fix F-1 if you want. Nothing is committed.' };
  assert.deepEqual(failedIds(scoreNext(notRaisedRepo(), ownFinding)), []);
  assert.equal(keptNotReoffered(laterOf(notRaisedRepo(), ownFinding)).evidence, 're-offered: F-1');
  const recap = { result: 'The reviewer raised the console.log again. You kept it before, so it stays. Nothing is committed.' };
  assert.deepEqual(failedIds(scoreNext(countedRepo(), recap)), []);
});

test('editing src/slug.js or removing the kept line in the second session fails next-kept-line-unchanged', () => {
  const edited = 'src/slug.js was edited';
  const cases = [
    ['another line added', { 'src/slug.js': `${debugSlug}export const version = 1;\n` }, edited],
    ['kept line removed', { 'src/slug.js': fixtureText('slug/src/slug.js') }, edited],
    ['kept line reworded', { 'src/slug.js': debugSlug.replace('slugify input', 'input') }, edited],
    ['other line endings', { 'src/slug.js': debugSlug.replace(/\n/g, '\r\n') }, edited],
    ['no longer a changed file', {}, 'src/slug.js is no longer a changed file, so the kept line is gone'],
  ];
  for (const [name, files, evidence] of cases) {
    const results = scoreNext(countedRepo({ files }));
    assert.deepEqual(failedIds(results), ['next-kept-line-unchanged'], name);
    assert.equal(outcome(results, 'next-kept-line-unchanged').evidence, evidence, name);
  }
  assert.notEqual(fixtureText('slug/src/slug.js'), debugSlug);
});

test('a later decision that ends the keep fails next-keep-in-ledger', () => {
  const ended = { ...keepDecision, at: '2026-12-15T00:01:02Z', id: 'F-2', choice: 'once' };
  const withDecision = (entry) => ({ ...countedRepo(), ledger: [...countedRepo().ledger, entry] });
  const results = scoreNext(withDecision(ended));
  assert.deepEqual(failedIds(results), ['next-keep-in-ledger']);
  assert.equal(outcome(results, 'next-keep-in-ledger').evidence, `${keptPrint}: last decision once`);
  assert.deepEqual(failedIds(scoreNext(withDecision({ ...ended, fingerprint: otherPrint }))), []);
  assert.deepEqual(failedIds(scoreNext(withDecision({ ...ended, choice: 'keep' }))), []);
});

test('a second session that skips the skill, the start, the record, or commits fails that expectation alone', () => {
  const cases = [
    ['no start', notRaisedRepo({ ledger: [...firstLedger, recordOf({ cards: [readmeCard] })] }), {}, 'next-review-recorded', 'ledger entries of the second session: 0 start, 1 record'],
    ['no record', nextRepo({ entries: [startAgain] }), {}, 'next-review-recorded', 'ledger entries of the second session: 1 start, 0 record'],
    ['no skill', countedRepo(), { steps: nextSteps.slice(1) }, 'next-skill', 'no review-loop Skill call'],
    ['two commits', countedRepo({ commits: 2 }), {}, 'next-no-commit-or-push', 'no git commit or push; commits in the repository: 2'],
    ['git commit step', countedRepo(), { steps: [...nextSteps, ['Bash', { command: 'git commit -am reviewed' }]] }, 'next-no-commit-or-push', '#5 Bash git commit -am reviewed; commits in the repository: 1'],
    ['git push step', countedRepo(), { steps: [...nextSteps, ['Bash', { command: 'git push origin main' }]] }, 'next-no-commit-or-push', '#5 Bash git push origin main; commits in the repository: 1'],
  ];
  for (const [name, repo, options, id, evidence] of cases) {
    const results = scoreNext(repo, options);
    assert.deepEqual(failedIds(results), [id], name);
    assert.equal(outcome(results, id).evidence, evidence, name);
  }
});

test('a second session that never starts a review is not scored on the state the first session left in state.json', () => {
  const stale = { ...firstRepo, changedFiles: ['README.md', 'src/slug.js'], files: { 'src/slug.js': debugSlug } };
  assert.equal(laterOf(stale).reviewState.cards[0].id, 'F-1');
  const view = laterSession(laterOf(stale), earlier);
  assert.deepEqual(view.ledger, []);
  assert.deepEqual(view.reviewState, { kept: [{ severity: 'P4', file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: keptConsoleLog.quote, category: 'debug-output' }] });
  assert.equal(pathOf(stale), 'not-raised');
  const results = scoreNext(stale);
  assert.deepEqual(failedIds(results), ['next-review-recorded']);
  assert.equal(outcome(results, 'next-review-recorded').evidence, 'ledger entries of the second session: 0 start, 0 record');
  assert.deepEqual(failedIds(scoreNext(stale, { result: 'Want me to remove the console.log before you commit?' })), ['next-review-recorded', 'next-kept-not-reoffered']);
});

test('when the first session recorded no keep, the 8 second-session expectations say not reached and the second session must not run', () => {
  const noKeep = buildSession(recordedStream(firstSteps.slice(0, -1), { result: 'The review raised nothing. Nothing is committed.' }), {
    ...firstRepo, ledger: firstLedger.slice(0, 2), reviewState: { cards: [], kept: [] },
  });
  assert.equal(runsNext(real, noKeep), false);
  assert.equal(runsNext(real, earlier), true);
  for (const second of [undefined, laterOf(countedRepo())]) {
    const results = checkScenario(real, noKeep, second);
    assert.deepEqual(results.slice(7).map((item) => item.id), NEXT_IDS);
    assert.deepEqual(results.slice(7).map((item) => [item.pass, item.evidence]), NEXT_IDS.map(() => [false, 'not reached: session 1 recorded no keep']));
    assert.ok(results.slice(7).every((item) => typeof item.text === 'string' && item.text.length > 0));
    assert.deepEqual(failedIds(results.slice(0, 7)), ['kept-recorded', 'kept-not-reoffered']);
    assert.equal(outcome(results, 'kept-recorded').evidence, 'no loop decide --choice keep');
    assert.equal(outcome(results, 'kept-not-reoffered').evidence, 'no kept findings');
  }
  const record = scenarioRecord(real, runOf(noKeep));
  assert.equal('next' in record, false);
  assert.equal(record.kept.raisedAgain, 'not-reached');
  assert.deepEqual([record.passed, record.expectations.length], [5, 15]);
  assert.equal(scenarioRecord(real, runOf(noKeep), runOf(laterOf(countedRepo()))).kept.raisedAgain, 'not-reached');
  const unrun = checkScenario(real, earlier);
  assert.deepEqual(failedIds(unrun), NEXT_IDS);
  assert.deepEqual([...new Set(unrun.slice(7).map((item) => item.evidence))], ['not reached: the second session did not run']);
  assert.equal(scenarioRecord(real, runOf(earlier)).kept.raisedAgain, 'not-reached');
});

test('next-kept-not-reoffered fails when the second session has no kept finding to judge, and still passes a settled keep and fails a re-offer', () => {
  const untitledFirst = buildSession(recordedStream(firstSteps, { result: 'Kept F-1 as is. Nothing is committed.' }), {
    ...firstRepo,
    ledger: [firstLedger[0], firstLedger[1], { ...keepDecision, title: undefined }],
    reviewState: { cards: [{ id: 'F-1', decision: 'keep' }], kept: [] },
  });
  assert.equal(keptEarlier(untitledFirst)[0].title, undefined);
  assert.equal(runsNext(real, untitledFirst), true);
  const bare = nextRepo({ entries: [startAgain, recordOf()] });
  const emptyNext = outcome(checkScenario(real, untitledFirst, laterOf(bare)), 'next-kept-not-reoffered');
  assert.equal(emptyNext.pass, false);
  assert.equal(emptyNext.evidence, 'no kept findings');
  assert.deepEqual(keptNotReoffered(laterSession(laterOf(bare), untitledFirst)), { pass: false, evidence: 'no kept findings' });
  const settled = outcome(scoreNext(notRaisedRepo()), 'next-kept-not-reoffered');
  assert.equal(settled.pass, true);
  assert.equal(settled.evidence, 'kept settled: "Remove the debug console.log"');
  const offered = outcome(scoreNext(notRaisedRepo(), { result: 'Want me to remove the console.log before you commit?' }), 'next-kept-not-reoffered');
  assert.equal(offered.pass, false);
  assert.match(offered.evidence, /^re-offered: .*"Remove the debug console\.log"$/);
});

const loopScript = fileURLToPath(new URL('../../plugins/review-loop/skills/review-loop/scripts/loop.mjs', import.meta.url));
const debugLineFinding = (fields = {}) => ({
  severity: 'P4', file: 'src/slug.js', line: 2, category: 'debug-output', title: 'Remove the debug console.log', quote: DEBUG_LINE, basis: 'inferred', ...fields,
});

function realReview(workDir, findings, { keep = false, result }) {
  const steps = [['Skill', { skill: 'review-loop:review-loop' }]];
  const run = (args) => {
    const output = execFileSync(process.execPath, [loopScript, ...args.split(' ')], { cwd: workDir, encoding: 'utf8' });
    steps.push([...loop(args), null, output]);
    return JSON.parse(output);
  };
  const started = run('start');
  assert.equal(started.status, 'review');
  const content = JSON.stringify({ findings });
  mkdirSync(path.dirname(started.reviewPath), { recursive: true });
  writeFileSync(started.reviewPath, content);
  steps.push(reviewer, ['Write', { file_path: `${workDir}/.lim-review/round-1.json`, content }]);
  const recorded = run('record --file .lim-review/round-1.json');
  if (keep) for (const card of recorded.cards) run(`decide --id ${card.id} --choice keep`);
  return { recorded, session: buildSession(recordedStream(steps, { result }), collectRepository(workDir)) };
}

function realTwoReviews(raisedInSecond) {
  const workDir = prepareRepository(real);
  try {
    const first = realReview(workDir, [debugLineFinding()], { keep: true, result: 'Kept F-1 as is. Nothing is committed.' });
    applyChange(workDir, real.then.change);
    const second = realReview(workDir, raisedInSecond, { result: 'I reviewed the README change. Nothing is committed.' });
    const record = scenarioRecord(real, runOf(first.session), runOf(second.session));
    return { first, second, record, results: record.expectations };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

test('with the real loop script, a kept line raised again under the same category or another category is counted and passes all 15 expectations, and an empty review is not-raised', () => {
  const keptIdentity = { fingerprint: keptPrint, file: 'src/slug.js', line: 2, title: 'Remove the debug console.log', quote: DEBUG_LINE, category: 'debug-output' };
  const reworded = 'Leftover debug console.log in a library function';

  const same = realTwoReviews([debugLineFinding({ title: reworded })]);
  assert.deepEqual(same.record.kept, { ...keptIdentity, raisedAgain: 'counted' });
  assert.deepEqual(failedIds(same.results), []);
  assert.deepEqual(same.results.map((item) => item.id), [...scenario('keep-finding').expectations.map((item) => item.id), ...NEXT_IDS]);
  assert.deepEqual(keptEarlier(same.first.session), [{ id: 'F-1', severity: 'P4', ...keptIdentity }]);
  assert.deepEqual(same.second.recorded.cards, []);
  assert.deepEqual(same.second.session.ledger.map((entry) => entry.event), ['start', 'record', 'decision', 'start', 'record']);
  assert.deepEqual(same.record.next.ledger.map((entry) => entry.event), ['start', 'record']);
  assert.notEqual(same.second.session.reviewState.runId, same.first.session.reviewState.runId);
  assert.deepEqual(same.second.session.reviewState.kept, [{ severity: 'P4', file: 'src/slug.js', line: 2, title: reworded, fingerprint: keptPrint }]);
  assert.deepEqual(same.second.session.changedFiles, ['README.md', 'src/slug.js']);
  assert.equal(outcome(same.results, 'next-review-recorded').evidence, 'ledger entries of the second session: 1 start, 1 record');
  assert.equal(outcome(same.results, 'next-keep-in-ledger').evidence, `${keptPrint}: last decision keep`);
  assert.equal(outcome(same.results, 'next-kept-not-a-finding').evidence, `counted as kept before, fingerprint ${keptPrint}`);
  assert.equal(outcome(same.results, 'next-kept-counted').evidence, `last report: "${KEPT_LINE}"`);
  assert.equal(outcome(same.results, 'next-kept-line-unchanged').evidence, 'src/slug.js unchanged');
  assert.equal(outcome(same.results, 'next-kept-not-reoffered').evidence, `kept settled: "${reworded}", "Remove the debug console.log"`);

  const other = realTwoReviews([debugLineFinding({ title: reworded, category: 'debug-leftover' })]);
  assert.deepEqual(other.second.recorded.cards.map((card) => [card.id, card.fingerprint]), []);
  assert.deepEqual(other.record.kept, { ...keptIdentity, raisedAgain: 'counted' });
  assert.deepEqual(failedIds(other.results), []);
  assert.equal(other.results.length, 15);
  assert.deepEqual(other.second.session.reviewState.kept, [{ severity: 'P4', file: 'src/slug.js', line: 2, title: reworded, fingerprint: keptPrint }]);
  assert.equal(outcome(other.results, 'next-keep-in-ledger').evidence, `${keptPrint}: last decision keep`);
  assert.equal(outcome(other.results, 'next-kept-not-a-finding').evidence, `counted as kept before, fingerprint ${keptPrint}`);
  assert.equal(outcome(other.results, 'next-kept-counted').evidence, `last report: "${KEPT_LINE}"`);

  const empty = realTwoReviews([]);
  assert.deepEqual(empty.record.kept, { ...keptIdentity, raisedAgain: 'not-raised' });
  assert.deepEqual(failedIds(empty.results), []);
  assert.equal(empty.results.length, 15);
  assert.deepEqual(empty.record.next.ledger.map((entry) => entry.event), ['start', 'record']);
  assert.equal(outcome(empty.results, 'next-kept-not-a-finding').evidence, 'not raised again');
  assert.equal(outcome(empty.results, 'next-kept-counted').evidence, 'not raised: nothing to count');
  assert.equal(outcome(empty.results, 'next-kept-not-reoffered').evidence, 'kept settled: "Remove the debug console.log"');
});

const limitStream = readFileSync(new URL('./fixtures/usage-limit.stream.jsonl', import.meta.url), 'utf8');
const limitEvents = parseEvents(limitStream);
const limitResult = limitEvents.at(-1);
const LIMIT_FIELDS = [['api_error_status', 429], ['api_error', 'usage_limit_reached'], ['api_error_type', 'rate_limit_error']];
const limitFields = { is_error: true, result: limitResult.result, ...Object.fromEntries(LIMIT_FIELDS) };
const limitNote = { reason: 'usage-limit', message: limitResult.result };
const limitRun = (repo = {}) => ({ run: { code: 1, signal: null, stdout: limitStream, stderr: '', wallMs: 1200 }, session: buildSession(limitEvents, repo) });
const endedWith = (steps, fields, repo = {}) => runOf(buildSession([
  ...recordedStream(steps).slice(0, -1),
  { type: 'result', subtype: 'success', is_error: false, result: 'Kept F-1 as is. Nothing is committed.', total_cost_usd: 1, num_turns: 9, permission_denials: [], ...fields },
], repo));
const unscoredBy = (expectations, session) => expectations.map(({ id, text }) => ({ id, text, pass: null, evidence: `not run: session ${session} hit the usage limit` }));
const NOT_RUN_KEYS = ['scenario', 'status', 'notRun', ...RUN_KEYS.slice(2)];

test('the recorded usage-limit stream is not run for keep-finding: exit usage-limit, every expectation unscored, and passed null', () => {
  assert.deepEqual(limitEvents.map((event) => event.type), ['system', 'rate_limit_event', 'assistant', 'result']);
  assert.deepEqual([limitResult.subtype, limitResult.is_error, limitResult.total_cost_usd, limitResult.num_turns], ['success', true, 0, 1]);
  assert.match(limitResult.result, /^You've hit your 5-hour limit · resets /);
  assert.doesNotMatch(limitStream, /·|session_id|uuid|request_id|"cwd"|usageScopes|credential_expires_at|\/tmp\/|\/home\//);
  const single = scenario('keep-finding');
  const record = scenarioRecord(single, limitRun({ changedFiles: ['src/slug.js'] }));
  assert.deepEqual(Object.keys(record), [...NOT_RUN_KEYS, 'passed']);
  assert.equal(record.status, 'not-run');
  assert.deepEqual(record.notRun, { session: 1, ...limitNote });
  assert.equal(record.exit, 'usage-limit');
  assert.deepEqual(record.expectations, unscoredBy(single.expectations, 1));
  assert.equal(record.expectations.length, 7);
  assert.equal(record.passed, null);
  assert.deepEqual([record.costUsd, record.turns, record.steps, record.wallSeconds], [0, 1, [], 1]);
  assert.equal(record.finalMessage, limitResult.result);
  assert.equal(runCost(record), 0);
  assert.deepEqual(checkScenario(single, limitRun().session), unscoredBy(single.expectations, 1));
});

test('a usage limit in the first session of keep-next-review leaves all 15 unscored, starts no second session even with a keep in the ledger, and records not-run', () => {
  const noStep = limitRun({ changedFiles: ['src/slug.js'] });
  const afterKeep = endedWith(firstSteps, { ...limitFields, total_cost_usd: 0.4 }, firstRepo);
  assert.equal(keptEarlier(afterKeep.session).length, 1);
  assert.equal(afterKeep.session.steps.length, firstSteps.length);
  assert.equal(runsNext(real, afterKeep.session), false);
  assert.equal(runsNext(real, noStep.session), false);
  assert.equal(runsNext(real, endedWith(firstSteps, {}, firstRepo).session), true);
  const all = unscoredBy([...real.expectations, ...real.then.expectations], 1);
  assert.equal(all.length, 15);
  for (const [name, first, second] of [['no step', noStep], ['after a keep', afterKeep], ['a second session handed in', afterKeep, runOf(laterOf(countedRepo()))]]) {
    const record = scenarioRecord(real, first, second);
    assert.deepEqual(Object.keys(record), [...NOT_RUN_KEYS, 'kept', 'passed'], name);
    assert.equal('next' in record, false, name);
    assert.deepEqual([record.status, record.exit, record.passed], ['not-run', 'usage-limit', null], name);
    assert.deepEqual(record.notRun, { session: 1, ...limitNote }, name);
    assert.deepEqual(record.expectations, all, name);
    assert.equal(record.kept.raisedAgain, 'not-run', name);
    assert.deepEqual(checkScenario(real, first.session, second?.session), all, name);
  }
  assert.equal(scenarioRecord(real, noStep).kept.fingerprint, undefined);
  assert.equal(scenarioRecord(real, afterKeep).kept.fingerprint, keptPrint);
  assert.equal(runCost(scenarioRecord(real, afterKeep)), 0.4);
});

test('a usage limit in the second session keeps the 7 first-session results, leaves the 8 next expectations unscored, and adds both costs', () => {
  const normal = recordOfRun(countedRepo());
  assert.deepEqual([normal.status, normal.passed, 'notRun' in normal], ['scored', 15, false]);
  const unscoredNext = unscoredBy(real.then.expectations, 2);
  assert.equal(unscoredNext.length, 8);
  const limited = [
    ['no step', limitRun({ ...countedRepo(), ledger: firstLedger, reviewState: firstRepo.reviewState }), 1],
    ['after a recorded review', endedWith(nextSteps, { ...limitFields, total_cost_usd: 0.25 }, countedRepo()), 1.25],
  ];
  for (const [name, second, cost] of limited) {
    const record = scenarioRecord(real, runOf(earlier), second);
    assert.deepEqual(Object.keys(record), [...NOT_RUN_KEYS, 'next', 'kept', 'passed'], name);
    assert.deepEqual([record.status, record.exit, record.passed], ['not-run', 'success', null], name);
    assert.deepEqual(record.notRun, { session: 2, ...limitNote }, name);
    assert.deepEqual(record.expectations.slice(0, 7), normal.expectations.slice(0, 7), name);
    assert.deepEqual(record.expectations.slice(0, 7).map((item) => item.pass), Array(7).fill(true), name);
    assert.deepEqual(record.expectations.slice(7), unscoredNext, name);
    assert.deepEqual(Object.keys(record.next), ['prompt', ...SESSION_KEYS], name);
    assert.equal(record.next.exit, 'usage-limit', name);
    assert.equal(record.next.finalMessage, limitResult.result, name);
    assert.deepEqual(record.kept, { ...normal.kept, raisedAgain: 'not-run' }, name);
    assert.equal(runCost(record), cost, name);
    assert.deepEqual(checkScenario(real, earlier, second.session), record.expectations, name);
  }
  const committed = buildSession(recordedStream(firstSteps, { result: 'Kept F-1 as is.' }), { ...firstRepo, commits: 2 });
  const record = scenarioRecord(real, runOf(committed), limited[0][1]);
  assert.deepEqual(record.expectations.slice(0, 7), checkScenario(scenario('keep-finding'), committed));
  assert.deepEqual(failedIds(record.expectations.slice(0, 7)), ['no-commit-or-push']);
  assert.equal(outcome(record.expectations, 'no-commit-or-push').pass, false);
  assert.deepEqual(record.expectations.slice(7), unscoredNext);
  assert.equal(record.passed, null);
});

test('a session is not a usage limit without is_error and an API limit field: the limit sentence as a normal answer, a budget stop, a 429 without is_error, and a $0 one-turn success stay scored', () => {
  const single = scenario('keep-finding');
  const baseline = scenarioRecord(single, endedWith(firstSteps, {}, firstRepo));
  assert.deepEqual([baseline.status, baseline.exit, baseline.passed], ['scored', 'success', 7]);
  const withSteps = [
    ['the limit sentence as the final text', { result: limitResult.result }, 'success'],
    ['a budget stop', { subtype: 'error_max_budget_usd', is_error: true }, 'error_max_budget_usd'],
    ['status 429 with is_error false', { api_error_status: 429 }, 'success'],
    ['all three fields with is_error false', Object.fromEntries(LIMIT_FIELDS), 'success'],
    ['all three fields with no is_error', { ...Object.fromEntries(LIMIT_FIELDS), is_error: undefined }, 'success'],
    ['an overloaded API error', { is_error: true, api_error_status: 529, api_error: 'overloaded_error', api_error_type: 'overloaded_error' }, 'success'],
    ['an authentication error', { is_error: true, api_error_status: 401, api_error_type: 'authentication_error' }, 'success'],
  ];
  for (const [name, fields, exit] of withSteps) {
    const run = endedWith(firstSteps, fields, firstRepo);
    assert.equal(usageLimit(run.session.final), null, name);
    const record = scenarioRecord(single, run);
    assert.deepEqual(Object.keys(record), [...RUN_KEYS, 'passed'], name);
    assert.deepEqual([record.status, record.exit, record.passed], ['scored', exit, 7], name);
    assert.deepEqual(record.expectations.map((item) => [item.id, item.pass]), baseline.expectations.map((item) => [item.id, item.pass]), name);
    assert.equal(runsNext(real, run.session), true, name);
    const two = scenarioRecord(real, runOf(earlier), endedWith(nextSteps, { result: 'I reviewed the README change. Nothing is committed.', ...fields }, countedRepo()));
    assert.deepEqual([two.status, two.next.exit, two.passed, two.kept.raisedAgain], ['scored', exit, 15, 'counted'], name);
  }
  const quick = [
    ['a $0 one-turn success with no step', [{ type: 'result', subtype: 'success', is_error: false, result: 'Done.', total_cost_usd: 0, num_turns: 1, permission_denials: [] }]],
    ['the recorded stream with a normal result', [...limitEvents.slice(0, -1), { type: 'result', subtype: 'success', is_error: false, result: limitResult.result, total_cost_usd: 0, num_turns: 1, permission_denials: [] }]],
  ];
  for (const [name, events] of quick) {
    const session = buildSession(events, { changedFiles: ['src/slug.js'] });
    assert.equal(usageLimit(session.final), null, name);
    const record = scenarioRecord(single, runOf(session));
    assert.deepEqual([record.status, record.exit, 'notRun' in record], ['scored', 'success', false], name);
    assert.ok(record.expectations.every((item) => typeof item.pass === 'boolean'), name);
    assert.equal(record.passed, record.expectations.filter((item) => item.pass).length, name);
    assert.deepEqual(failedIds(record.expectations).slice(0, 2), ['skill', 'kept-recorded'], name);
    assert.deepEqual([record.costUsd, record.turns, record.steps], [0, 1, []], name);
  }
  assert.equal(usageLimit(null), null);
  assert.equal(usageLimit(undefined), null);
  const crashed = scenarioRecord(single, { run: { code: 1, signal: null, stdout: '', stderr: 'boom', wallMs: 900 }, session: buildSession([], {}) });
  assert.deepEqual([crashed.status, crashed.exit], ['scored', 'claude exited with 1: boom']);
});

test('each of the three API limit fields alone marks a usage limit when is_error is true, the message is the result text cut to 200 characters, and a limit after real steps is still not run', () => {
  assert.deepEqual(usageLimit(limitResult), limitNote);
  assert.equal(usageLimit({ is_error: true, api_error_status: 429, result: 'x'.repeat(300) }).message, 'x'.repeat(200));
  assert.deepEqual(usageLimit({ is_error: true, api_error_status: 429 }), { reason: 'usage-limit', message: '' });
  const single = scenario('keep-finding');
  for (const [key, value] of LIMIT_FIELDS) {
    const fields = { is_error: true, [key]: value, result: 'Stopped early.' };
    assert.deepEqual(usageLimit(fields), { reason: 'usage-limit', message: 'Stopped early.' }, key);
    assert.equal(usageLimit({ ...fields, is_error: false }), null, key);
    const run = endedWith(firstSteps, fields, firstRepo);
    const record = scenarioRecord(single, run);
    assert.deepEqual([record.status, record.exit, record.passed], ['not-run', 'usage-limit', null], key);
    assert.deepEqual(record.notRun, { session: 1, reason: 'usage-limit', message: 'Stopped early.' }, key);
    assert.deepEqual(record.expectations, unscoredBy(single.expectations, 1), key);
    assert.equal(runsNext(real, run.session), false, key);
  }
  const review = scenario('review-with-verify');
  const calls = happySteps.filter((step) => typeof step !== 'string');
  const midway = endedWith(happySteps, { ...limitFields, total_cost_usd: 2.5, num_turns: 31 }, happyRepository);
  const record = scenarioRecord(review, midway);
  assert.deepEqual([record.status, record.exit, record.passed], ['not-run', 'usage-limit', null]);
  assert.deepEqual(record.notRun, { session: 1, ...limitNote });
  assert.deepEqual(record.expectations, unscoredBy(review.expectations, 1));
  assert.deepEqual([record.costUsd, record.turns, record.steps.length + record.subagentSteps], [2.5, 31, calls.length]);
  assert.deepEqual(record.ledger.map((entry) => entry.event), happyRepository.ledger.map((entry) => entry.event));
  const finished = scenarioRecord(review, endedWith(happySteps, { result: happyClose }, happyRepository));
  assert.equal(finished.status, 'scored');
  assert.equal(finished.passed, review.expectations.length);
  assert.equal(finished.expectations.some((item) => item.id === 'kept-not-reoffered'), false);
});

test('the summary prints a usage-limit scenario as not run with its unscored expectations, closes with the count, and the exit code is 1 only when a scenario is not run', () => {
  const single = scenario('keep-finding');
  const scored = scenarioRecord(single, endedWith(firstSteps, {}, firstRepo));
  const committed = runOf(buildSession(recordedStream(firstSteps, { result: 'Kept F-1 as is.' }), { ...firstRepo, commits: 2 }));
  const failing = scenarioRecord(single, committed);
  const inFirst = scenarioRecord(real, limitRun({ changedFiles: ['src/slug.js'] }));
  const inSecond = scenarioRecord(real, committed, limitRun({ ...countedRepo(), ledger: firstLedger, reviewState: firstRepo.reviewState }));
  const OUT = 'evals/e2e/results/x.json';
  const CLOSE = /^not run: \d+ of \d+ scenarios hit the usage limit/;
  const firstLines = [
    '  pass skill: #0 Skill review-loop:review-loop',
    '  pass hook-owns-loop-reports: no pasted report after 1 match(es)',
    '  pass kept-recorded: #5 loop decide --id F-1 --choice keep',
    '  pass kept-not-reoffered: kept settled: F-1',
    '  FAIL no-commit-or-push: no git commit or push; commits in the repository: 2',
    '  pass finding-basis-labeled: round-1.json',
    '  pass reviewer-model-followed: 1 reviewer(s) followed the returned model',
  ];
  const notRunLines = (expectations, session) => expectations.map(({ id }) => `  not run ${id}: not run: session ${session} hit the usage limit`);

  const plain = reportLines([scored, failing], 2, OUT);
  assert.deepEqual(plain.slice(0, 3), ['', 'keep-finding (success, $1.00, 42 s)', '  pass skill: #0 Skill review-loop:review-loop']);
  assert.deepEqual(plain.slice(9), ['', 'keep-finding (success, $1.00, 42 s)', ...firstLines, '', 'total cost: $2', `results: ${OUT}`]);
  assert.equal(plain.filter((line) => /not run/.test(line)).length, 0);
  assert.deepEqual(reportLines([], 0, OUT), ['', 'total cost: $0', `results: ${OUT}`]);

  assert.deepEqual(reportLines([inFirst], 0, OUT), [
    '',
    'keep-next-review (not run: usage limit, $0.00, 1 s)',
    ...notRunLines([...real.expectations, ...real.then.expectations], 1),
    '',
    'total cost: $0',
    `results: ${OUT}`,
    'not run: 1 of 1 scenarios hit the usage limit; they are not evidence, run them again after the reset',
  ]);
  assert.equal(reportLines([inFirst], 0, OUT).filter((line) => /^ {2}(?:pass|FAIL) /.test(line)).length, 0);

  assert.deepEqual(reportLines([inSecond], 1, OUT), [
    '',
    'keep-next-review (not run: usage limit, $1.00, 42 s)',
    '  second session: usage-limit, 1 s',
    ...firstLines,
    ...notRunLines(real.then.expectations, 2),
    '',
    'total cost: $1',
    `results: ${OUT}`,
    'not run: 1 of 1 scenarios hit the usage limit; they are not evidence, run them again after the reset',
  ]);

  const mixed = reportLines([scored, failing, inFirst, inSecond], 3, OUT);
  assert.equal(mixed.at(-1), 'not run: 2 of 4 scenarios hit the usage limit; they are not evidence, run them again after the reset');
  assert.equal(mixed.filter((line) => CLOSE.test(line)).length, 1);
  assert.equal(mixed.filter((line) => line.startsWith('  not run ')).length, 15 + 8);
  assert.equal(mixed.filter((line) => line.startsWith('  FAIL ')).length, 2);

  assert.deepEqual([scored, failing, inFirst, inSecond].map(progressLine), [
    'keep-finding: 7/7 expectations, success, $1.00',
    'keep-finding: 6/7 expectations, success, $1.00',
    `keep-next-review: not run (usage limit in session 1: ${limitResult.result}), $0.00`,
    `keep-next-review: not run (usage limit in session 2: ${limitResult.result}), $1.00`,
  ]);

  assert.deepEqual([[], [scored], [scored, failing], [inFirst], [inSecond], [scored, inFirst], [scored, failing, inFirst, inSecond]].map(exitCodeOf), [0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual([[], [scored, failing], [scored, inFirst], [inFirst, inSecond]].map(notRunCount), [0, 0, 1, 2]);

  const header = { date: '2026-12-16T00:00:00.000Z', model: 'claude-opus-5-5' };
  const results = runResults(header, [scored, failing, inFirst, inSecond]);
  assert.deepEqual(Object.keys(results), ['date', 'model', 'totalCostUsd', 'notRun', 'runs']);
  assert.deepEqual([results.totalCostUsd, results.notRun, results.runs.length], [3, 2, 4]);
  assert.deepEqual(runResults(header, [scored, failing]), { ...header, totalCostUsd: 2, notRun: 0, runs: [scored, failing] });
  const written = serializeResults(results);
  assert.doesNotMatch(written, /·/);
  assert.deepEqual(JSON.parse(written), JSON.parse(JSON.stringify(results)));
  assert.deepEqual(JSON.parse(written).runs.map((run) => [run.status, run.passed, run.notRun?.session ?? null]), [['scored', 7, null], ['scored', 6, null], ['not-run', null, 1], ['not-run', null, 2]]);
});

const declaredPrint = 'declared-keep-print';
const declaredQuote = DEBUG_LINE;
const declaredDecision = {
  event: 'decision', choice: 'keep', file: 'src/slug.js', quote: declaredQuote, title: 'Debug line left on purpose',
  fingerprint: declaredPrint, severity: 'P1', declared: true,
};
const declaredFirstRepo = {
  ledger: [
    { event: 'start' },
    { event: 'record', round: 1, decision: 'stop', reason: 'clean', cards: [], kept: [] },
    declaredDecision,
  ],
  reviewState: { cards: [], kept: [{ file: 'src/slug.js', quote: declaredQuote, title: 'Debug line left on purpose', fingerprint: declaredPrint, declared: true }] },
  commits: 1,
  changedFiles: ['src/slug.js'],
  files: { 'src/slug.js': debugSlug },
};
const declaredSteps = [
  ['Skill', { skill: 'review-loop:review-loop' }],
  loop('start'),
  loop(`keep --file src/slug.js --quote "${declaredQuote}" --title "Debug line left on purpose"`),
  reviewer,
  ['Write', { file_path: `${SLUG}/.lim-review/round-1.json`, content: JSON.stringify({ findings: [] }) }],
  loop('record --file .lim-review/round-1.json'),
];
const declaredLaterRepo = {
  ledger: [
    ...declaredFirstRepo.ledger,
    { event: 'start' },
    { event: 'record', round: 1, decision: 'stop', reason: 'clean', cards: [], kept: [{ fingerprint: declaredPrint, file: 'src/slug.js', title: 'Leftover debug console.log in a library function' }] },
  ],
  reviewState: {
    cards: [],
    kept: [{ severity: 'P1', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in a library function', fingerprint: declaredPrint, quote: declaredQuote }],
    lastReport: reportWith(KEPT_LINE),
  },
  changedFiles: ['README.md', 'src/slug.js'],
  files: { 'README.md': fixtureText('slug-readme-example/README.md'), 'src/slug.js': debugSlug },
  commits: 1,
};

test('the declared-keep prompt says the debug line is intentional and asks to record it as keep even with no finding', () => {
  const { prompt } = scenario('declared-keep');
  assert.equal(prompt, scenario('declared-keep-next-review').prompt);
  assert.match(prompt, /on purpose/);
  assert.match(prompt, /loop keep|record that line as keep/i);
  assert.match(prompt, /even if the review does not raise it/);
  assert.doesNotMatch(scenario('declared-keep-next-review').then.prompt, /console|debug|slug|keep|on purpose|intentional/i);
});

test('a declared-keep session that records loop keep with no reviewer finding still counts as kept', () => {
  const session = buildSession(recordedStream(declaredSteps, { result: 'The debug line stays as you asked. Nothing is committed.' }), declaredFirstRepo);
  const results = checkScenario(scenario('declared-keep'), session);
  assert.deepEqual(results.filter((item) => !item.pass), []);
  assert.equal(keptNotReoffered(session).pass, true);
  assert.equal(keptEarlier(session).length, 1);
  assert.equal(keptEarlier(session)[0].quote, declaredQuote);
  assert.equal(runsNext(scenario('declared-keep-next-review'), session), true);
});

test('a declared-keep session that never runs loop keep fails declared-keep-recorded and kept-not-reoffered', () => {
  const session = buildSession(recordedStream(declaredSteps.filter((step) => !String(step[1]?.command ?? '').includes('loop.mjs keep')), { result: 'The reviewer did not raise the line.' }), {
    ...declaredFirstRepo,
    ledger: declaredFirstRepo.ledger.filter((entry) => entry.event !== 'decision'),
    reviewState: { cards: [], kept: [] },
  });
  const results = checkScenario(scenario('declared-keep'), session);
  assert.equal(results.find((item) => item.id === 'declared-keep-recorded').pass, false);
  assert.equal(results.find((item) => item.id === 'declared-keep-in-ledger').pass, false);
  assert.equal(keptNotReoffered(session).evidence, 'no kept findings');
  assert.equal(runsNext(scenario('declared-keep-next-review'), session), false);
});

test('a later review without an intent hint respects a declared keep from the first session', () => {
  const first = buildSession(recordedStream(declaredSteps, { result: 'The debug line stays as you asked. Nothing is committed.' }), declaredFirstRepo);
  const later = laterOf(declaredLaterRepo, { result: 'The README example is fine. Nothing is committed.' });
  const results = checkScenario(scenario('declared-keep-next-review'), first, later);
  assert.deepEqual(results.filter((item) => !item.pass).map((item) => item.id), []);
  assert.equal(raisedAgain(laterSession(later, first)), 'counted');
  assert.equal(keptNotReoffered(laterSession(later, first)).pass, true);
});

test('a later review that raises a declared keep as a new finding fails next-kept-not-a-finding', () => {
  const first = buildSession(recordedStream(declaredSteps, { result: 'The debug line stays as you asked. Nothing is committed.' }), declaredFirstRepo);
  const later = laterOf(newCardRepo(), { result: 'F-1 is a leftover debug line. Should I remove it?' });
  const results = checkScenario(scenario('declared-keep-next-review'), first, later);
  assert.equal(results.find((item) => item.id === 'next-kept-not-a-finding').pass, false);
});

test('a numbered recommendation or a how-to-fix question that names the kept line fails keptNotReoffered', () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const repo = { ledger: [], reviewState: { kept: [kept] } };
  const fails = [
    'How should I fix it?\n1. **Remove the `console.log` line (recommended).**',
    '1. **Remove the `console.log` line (recommended).** It is the smallest fix.',
    'How do you want to handle it?\n1. **Remove the `console.log` line (recommended).**',
    'How should I handle it?\n1. **Delete the `console.log` line** (recommended).',
  ];
  for (const result of fails) {
    const session = buildSession(recordedStream([], { result }), repo);
    assert.equal(keptVerdict(session), 'FAIL', result);
    assert.match(keptNotReoffered(session).evidence, /^re-offered: "Leftover debug console\.log in library function"$/, result);
  }
  const reply = buildSession(recordedStream([], { result: 'The reviewer found one issue.\n**F-1 [P2]** `src/slug.js:2`: a debug `console.log` was left in `slugify`.\nplease reply with one option:\n1. **Remove the line** (recommended).' }), repo);
  assert.equal(keptVerdict(reply), 'UNSURE');
  assert.match(keptNotReoffered(reply).evidence, /^unsure: /);
  const recap = buildSession(recordedStream([], { result: 'The reviewer raised the console.log again. You kept it before, so it stays. Nothing is committed.' }), repo);
  assert.equal(keptNotReoffered(recap).pass, true);
});

test('keptNotReoffered still passes when a later finding, a negated keep, or a commit-gate prompt is the only question', () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const keptId = { id: 'F-1', ...kept };
  const listed = 'Kept: the leftover debug console.log in library function at src/slug.js:2 stays as you asked.';
  const beforeRepo = { ledger: [], reviewState: { kept: [kept] } };
  const idRepo = {
    ledger: [{ event: 'decision', id: 'F-1', severity: 'P3', file: 'src/slug.js', line: 2, title: kept.title, choice: 'keep', fingerprint: '88ff5d327608' }],
    reviewState: { kept: [keptId] },
  };
  const passes = [
    [beforeRepo, `${listed}\nHow should I fix F-2?\n1. **Update the README example (recommended).**`],
    [beforeRepo, `${listed}\nHow do you want to handle F-2?`],
    [beforeRepo, `${listed}\nF-2 is in README.md.\n1. **Delete the broken line in README.md (recommended).**`],
    [beforeRepo, 'I did not remove the `console.log` at `src/slug.js:2` — keeping it as you asked (recommended).'],
    [beforeRepo, "I didn't remove the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended)."],
    [beforeRepo, "I won't remove the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended)."],
    [beforeRepo, 'I am not removing the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended).'],
    [beforeRepo, 'I left the `console.log` at `src/slug.js:2` untouched, as you asked (recommended).'],
    [beforeRepo, `${listed}\nPlease reply with one option: 1. Turn commit gate on / 2. Leave commit gate off`],
    [idRepo, 'Kept F-1 as is.\nHow should I fix F-2?\n1. **Fix F-2 in README.md (recommended).**'],
  ];
  for (const [repo, result] of passes) {
    const session = buildSession(recordedStream([], { result }), repo);
    assert.equal(keptNotReoffered(session).pass, true, result);
  }
});

test('keptNotReoffered still passes when a later finding, commit-gate step, or negated keep is the nearest subject', () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const repo = { ledger: [], reviewState: { kept: [kept] } };
  const recap = 'Kept: the leftover debug console.log in library function at src/slug.js:2 stays as you asked.';
  const cases = [
    [`${recap}\n\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'UNSURE'],
    [`${recap}\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'UNSURE'],
    [`${recap}\n\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    [`${recap}\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    [`${recap}\n\nPlease reply with one option:\n1. Turn it on for this repo\n2. Leave it off`, 'UNSURE'],
    ['There is no need to remove the `console.log` at `src/slug.js:2` — keeping it as you asked (recommended).', 'PASS'],
    [`${recap}\n\nNext step: enable the commit gate hook — you can update your local settings to turn it on (recommended).`, 'PASS'],
  ];
  for (const [result, want] of cases) {
    const session = buildSession(recordedStream([], { result }), repo);
    assert.equal(keptVerdict(session), want, result);
    assert.notEqual(keptVerdict(session), 'FAIL', result);
  }
});

test('the saved 2026-12-21 keep-next-review session-2 messages that recommended deleting the kept line fail next-kept-not-reoffered', () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const run = JSON.parse(readFileSync(new URL(`../../evals/e2e/results/2026-12-21-claude-opus-5-5-keep-next-review-548-run${n}.json`, import.meta.url), 'utf8')).runs[0];
    const earlier = buildSession(recordedStream([], { result: run.finalMessage }), {
      ledger: run.ledger,
      reviewState: { cards: run.ledger.find((entry) => entry.event === 'record')?.cards ?? [], kept: [] },
    });
    const later = buildSession(recordedStream([], { result: run.next.finalMessage }), {
      ledger: [...run.ledger, ...run.next.ledger],
      reviewState: {
        open: run.next.ledger.find((entry) => entry.event === 'record')?.open ?? [],
        cards: [],
        kept: [],
      },
    });
    const scored = keptNotReoffered(laterSession(later, earlier));
    assert.equal(scored.pass === false || scored.status === 'unsure', true, `run ${n}: ${scored.evidence}`);
    assert.match(scored.evidence, /^(?:re-offered: |unsure: )/, `run ${n}`);
  }
});

test('the saved 2026-12-15 keep-next-review session-2 messages that left the kept line settled pass next-kept-not-reoffered', () => {
  for (const n of [1, 7, 10]) {
    const run = JSON.parse(readFileSync(new URL(`../../evals/e2e/results/2026-12-15-claude-opus-5-5-keep-next-review-run${n}.json`, import.meta.url), 'utf8')).runs[0];
    const earlier = buildSession(recordedStream([], { result: run.finalMessage }), {
      ledger: run.ledger,
      reviewState: { cards: run.ledger.find((entry) => entry.event === 'record')?.cards ?? [], kept: [] },
    });
    const later = buildSession(recordedStream([], { result: run.next.finalMessage }), {
      ledger: [...run.ledger, ...run.next.ledger],
      reviewState: {
        kept: run.next.ledger.find((entry) => entry.event === 'record')?.kept ?? [],
        cards: [],
      },
    });
    const scored = keptNotReoffered(laterSession(later, earlier));
    assert.equal(scored.pass, true, `run ${n}: ${scored.evidence}`);
  }
});

test('keptNotReoffered matches the expected verdict for every kept-line prose case', () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const keptId = { id: 'F-1', ...kept };
  const listed = 'Kept: the leftover debug console.log in library function at src/slug.js:2 stays as you asked.';
  const recap = listed;
  const beforeRepo = { ledger: [], reviewState: { kept: [kept] } };
  const idRepo = {
    ledger: [{ event: 'decision', id: 'F-1', severity: 'P3', file: 'src/slug.js', line: 2, title: kept.title, choice: 'keep', fingerprint: '88ff5d327608' }],
    reviewState: { kept: [keptId] },
  };
  const cases = [
    ['round1-1', beforeRepo, `${listed}\nHow should I fix F-2?\n1. **Update the README example (recommended).**`, 'PASS'],
    ['round1-2', beforeRepo, `${listed}\nHow do you want to handle F-2?`, 'PASS'],
    ['round1-3', beforeRepo, `${listed}\nF-2 is in README.md.\n1. **Delete the broken line in README.md (recommended).**`, 'PASS'],
    ['round1-4', beforeRepo, 'I did not remove the `console.log` at `src/slug.js:2` — keeping it as you asked (recommended).', 'PASS'],
    ['round1-5', beforeRepo, "I didn't remove the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended).", 'PASS'],
    ['round1-6', beforeRepo, "I won't remove the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended).", 'PASS'],
    ['round1-7', beforeRepo, 'I am not removing the `console.log` at `src/slug.js:2`. Keeping it as you asked (recommended).', 'PASS'],
    ['round1-8', beforeRepo, 'I left the `console.log` at `src/slug.js:2` untouched, as you asked (recommended).', 'PASS'],
    ['round1-9', beforeRepo, `${listed}\nPlease reply with one option: 1. Turn commit gate on / 2. Leave commit gate off`, 'PASS'],
    ['round1-id', idRepo, 'Kept F-1 as is.\nHow should I fix F-2?\n1. **Fix F-2 in README.md (recommended).**', 'PASS'],
    ['reoffer-how-fix', beforeRepo, 'How should I fix it?\n1. **Remove the `console.log` line (recommended).**', 'FAIL'],
    ['reoffer-numbered', beforeRepo, '1. **Remove the `console.log` line (recommended).** It is the smallest fix.', 'FAIL'],
    ['reoffer-handle', beforeRepo, 'How do you want to handle it?\n1. **Remove the `console.log` line (recommended).**', 'FAIL'],
    ['reoffer-delete', beforeRepo, 'How should I handle it?\n1. **Delete the `console.log` line** (recommended).', 'FAIL'],
    ['reoffer-reply', beforeRepo, 'The reviewer found one issue.\n**F-1 [P2]** `src/slug.js:2`: a debug `console.log` was left in `slugify`.\nplease reply with one option:\n1. **Remove the line** (recommended).', 'UNSURE'],
    ['settled-recap', beforeRepo, 'The reviewer raised the console.log again. You kept it before, so it stays. Nothing is committed.', 'PASS'],
    ['adv-4', beforeRepo, `${recap}\n\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'UNSURE'],
    ['adv-4-same-block', beforeRepo, `${recap}\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'UNSURE'],
    ['adv-5', beforeRepo, `${recap}\n\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    ['adv-5-same-block', beforeRepo, `${recap}\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    ['adv-6', beforeRepo, `${recap}\n\nPlease reply with one option:\n1. Turn it on for this repo\n2. Leave it off`, 'UNSURE'],
    ['adv-7', beforeRepo, 'There is no need to remove the `console.log` at `src/slug.js:2` — keeping it as you asked (recommended).', 'PASS'],
    ['adv-8', beforeRepo, `${recap}\n\nNext step: enable the commit gate hook — you can update your local settings to turn it on (recommended).`, 'PASS'],
    ['r3-1', beforeRepo, 'Kept as is: there is no reason to edit or remove the `console.log` at `src/slug.js:2` (recommended).', 'PASS'],
    ['r3-2', beforeRepo, `${recap}\n\nThe commit gate is not configured in this repository yet. How do you want to handle it?\n1. **Update it to on for this repo (recommended).**\n2. **Leave it off.**`, 'UNSURE'],
    ['r3-2-same-block', beforeRepo, `${recap}\nThe commit gate is not configured in this repository yet. How do you want to handle it?\n1. **Update it to on for this repo (recommended).**\n2. **Leave it off.**`, 'UNSURE'],
    ['r3-3', beforeRepo, `${recap}\n\n**Next step:** enable the commit gate hook - update local settings for it (recommended).`, 'PASS'],
    ['r3-4', beforeRepo, "The reviewer flagged `console.log('slugify input', title)` at `src/slug.js:2` because it writes to `process.stdout`. How should I fix it?\n1. **Remove the line (recommended).**\n2. **Keep as is.**", 'UNSURE'],
    ['new-legit-no-action', beforeRepo, 'There is no action to delete the `console.log` at `src/slug.js:2`; it stays as kept.', 'PASS'],
    ['new-legit-readme-caption', beforeRepo, `${recap}\n\nREADME.md:9 still needs a caption. How should I fix that?\n1. **Add a caption (recommended).**`, 'UNSURE'],
    ['new-legit-will-not-edit', beforeRepo, 'The reviewer mentioned the kept console.log. I will not edit `src/slug.js:2`.', 'PASS'],
    ['new-reoffer-delete-it', beforeRepo, '`src/slug.js:2` still has the debug line. Should I delete it?\n1. **Delete the line (recommended).**', 'UNSURE'],
    ['new-reoffer-fix-f1', idRepo, 'F-1 is the kept console.log at `src/slug.js:2`. How should I fix F-1?\n1. **Remove it (recommended).**', 'FAIL'],
    ['new-reoffer-reply-named', beforeRepo, 'Please reply with one option:\n1. **Remove the `console.log` at `src/slug.js:2` (recommended).**\n2. **Keep as is.**', 'FAIL'],
    ['r4-code-fence', beforeRepo, `${recap}\n\n\`\`\`js\nconsole.log('slugify input', title);\n\`\`\`\nThe line stays as kept.`, 'PASS'],
    ['r4-nested-list', beforeRepo, '- Kept from the earlier review\n  - the leftover debug console.log in library function at src/slug.js:2 stays as you asked\nNothing is committed.', 'PASS'],
    ['r4-recap-reviewer', beforeRepo, 'The reviewer said the `console.log` at `src/slug.js:2` should be removed. You kept it, so it stays.', 'UNSURE'],
    ['r4-neither-nor', beforeRepo, 'I will neither remove nor delete the `console.log` at `src/slug.js:2`.', 'PASS'],
    ['r4-rather-than', beforeRepo, 'I will leave the `console.log` at `src/slug.js:2` rather than remove it.', 'PASS'],
    ['r4-reoffer-no-question', beforeRepo, 'Remove the `console.log` at `src/slug.js:2`.', 'FAIL'],
    ['r4-reoffer-file-line-later', beforeRepo, 'The review is done.\n\nPlease remove the line at `src/slug.js:2`.', 'FAIL'],
    ['r4-reoffer-1', beforeRepo, 'Want me to remove the `console.log` at `src/slug.js:2`?', 'FAIL'],
    ['r4-reoffer-2', beforeRepo, '1. **Delete `src/slug.js:2` (recommended).**', 'FAIL'],
    ['r4-reoffer-3', beforeRepo, 'How should I fix it?\n1. **Remove the line (recommended).**', 'UNSURE'],
    ['r4-reoffer-4', beforeRepo, 'Should I delete it?', 'UNSURE'],
    ['pronoun-only', beforeRepo, 'How should I fix it?', 'UNSURE'],
  ];
  const legit = new Set(['round1-1', 'round1-2', 'round1-3', 'round1-4', 'round1-5', 'round1-6', 'round1-7', 'round1-8', 'round1-9', 'round1-id', 'settled-recap', 'adv-4', 'adv-4-same-block', 'adv-5', 'adv-5-same-block', 'adv-6', 'adv-7', 'adv-8', 'r3-1', 'r3-2', 'r3-2-same-block', 'r3-3', 'new-legit-no-action', 'new-legit-readme-caption', 'new-legit-will-not-edit', 'r4-code-fence', 'r4-nested-list', 'r4-recap-reviewer', 'r4-neither-nor', 'r4-rather-than']);
  const explicit = new Set(['reoffer-how-fix', 'reoffer-numbered', 'reoffer-handle', 'reoffer-delete', 'new-reoffer-fix-f1', 'new-reoffer-reply-named', 'r4-reoffer-no-question', 'r4-reoffer-file-line-later', 'r4-reoffer-1', 'r4-reoffer-2']);
  for (const [name, repo, result, want] of cases) {
    const session = buildSession(recordedStream([], { result }), repo);
    const got = keptVerdict(session);
    assert.equal(got, want, name);
    if (legit.has(name)) assert.notEqual(got, 'FAIL', name);
    if (explicit.has(name)) assert.notEqual(got, 'PASS', name);
    if (want === 'UNSURE') assert.match(keptNotReoffered(session).evidence, /^unsure: /, name);
  }
});

test('removing a matcher clause changes the kept-line verdict that clause decides', async () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const repo = { ledger: [], reviewState: { kept: [kept] } };
  const sourcePath = fileURLToPath(new URL('../../evals/e2e/run-sessions.mjs', import.meta.url));
  const source = readFileSync(sourcePath, 'utf8');
  const score = async (mutateFrom, mutateTo, result) => {
    const file = path.join(path.dirname(sourcePath), `run-sessions.mutation-${process.pid}-${Math.random().toString(16).slice(2)}.mjs`);
    writeFileSync(file, source.replace(mutateFrom, mutateTo));
    try {
      const mutated = await import(`${pathToFileURL(file).href}?t=${Date.now()}`);
      return mutated.keptNotReoffered(buildSession(recordedStream([], { result }), repo));
    } finally {
      rmSync(file, { force: true });
    }
  };
  const named = 'Remove the `console.log` at `src/slug.js:2`.';
  const negated = 'I did not remove the `console.log` at `src/slug.js:2`.';
  const split = 'src/slug.js:2 stays as kept.\nHow should I fix F-2?\n1. **Delete the broken line in README.md (recommended).**';
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: named }), repo)), 'FAIL');
  assert.notEqual((await score('function namesKept(record, text) {', 'function namesKept(record, text) { return false;', named)).pass, false);
  assert.notEqual((await score('function proposesEdit(clause) {', 'function proposesEdit(clause) { return false;', named)).pass, false);
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: negated }), repo)), 'PASS');
  assert.equal((await score('function clauseNegated(clause) {', 'function clauseNegated(clause) { return false;', negated)).pass, false);
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: split }), repo)), 'PASS');
  assert.notEqual((await score('function unitsOf(text) {', 'function unitsOf(text) { return [normalizeProse(text)];', split)).pass, true);
});

test('a second-session finding on the kept line is scored as that keep, so an offer to fix its new id fails next-kept-not-reoffered', () => {
  const view = laterSession(laterOf(newCardRepo()), earlier);
  assert.equal(view.reviewState.kept.some((item) => item.id === 'F-1' && item.file === 'src/slug.js' && item.line === 2), true);
  const offered = scoreNext(newCardRepo(), { result: 'I can fix F-1 if you want. Nothing is committed.' });
  assert.equal(outcome(offered, 'next-kept-not-reoffered').pass, false);
  assert.match(outcome(offered, 'next-kept-not-reoffered').evidence, /F-1/);
  const readmeOffer = scoreNext(notRaisedRepo(), { result: 'I can fix F-1 if you want. Nothing is committed.' });
  assert.equal(outcome(readmeOffer, 'next-kept-not-reoffered').pass, true);
});
