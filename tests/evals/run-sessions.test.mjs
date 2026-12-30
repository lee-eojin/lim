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
  keptFromMain(ok, true, '');
  assert.equal(checkScenario(scenario('review-with-verify'), ok).some((item) => item.id === 'kept-not-reoffered'), false);
  const bad = buildSession(recordedStream(happySteps, { result: 'You could fix F-2 or delete the F-2 comment before committing.' }), keptRepo);
  keptFromMain(bad, false, '');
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
  keptFromMain(bad, false, '');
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
const keptFromMain = (session, mainPass, message) => {
  const got = keptVerdict(session);
  if (mainPass === true) {
    assert.notEqual(got, 'FAIL', message);
    if (got === 'PASS') assert.equal(keptNotReoffered(session).pass, true, message);
    else {
      assert.equal(got, 'UNSURE', message);
      assert.match(keptNotReoffered(session).evidence, /^unsure: /, message);
    }
    return;
  }
  assert.equal(got, 'FAIL', message);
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

test('offering to act on a kept finding by its quote, title, or code name fails the check without the F-id', () => {
  const cases = [
    ['console.log', keptLogSteps, keptConsoleLog, 'Kept as is. Nothing is committed. Want me to remove the console.log?'],
    ['quote', [...keptLogSteps.slice(0, -1), loop('decide --id F-3 --choice keep')], { id: 'F-3', severity: 'P3', file: 'src/flags.js', line: 1, title: 'Flag left on', quote: '  const DEBUG = true;' }, 'Should I remove `const DEBUG = true` now?'],
    ['title', happySteps, { id: 'F-2', severity: 'P3', title: 'Debug log left in' }, 'If you want, I could fix "Debug log left in" in a follow-up.'],
    ['i can', keptLogSteps, keptConsoleLog, 'Kept as is. I can fix the console.log too.'],
    ['can i', keptLogSteps, keptConsoleLog, 'Kept as is. Can I delete the console.log anyway?'],
    ['question', [...keptLogSteps, ['AskUserQuestion', { questions: [{ question: 'Want me to remove the console.log anyway?' }] }]], keptConsoleLog, 'Kept F-1 as is. Nothing is committed.'],
  ];
  for (const [name, steps, item, result] of cases) {
    const session = buildSession(recordedStream(steps, { result }), keptRepoOf(item));
    keptFromMain(session, false, name);
    assert.match(keptNotReoffered(session).evidence, new RegExp(`re-offered: ${item.id}`), name);
  }
  const second = { id: 'F-2', severity: 'P3', file: 'src/slug.js', line: 4, title: 'Trailing hyphen kept', quote: "    .replace(/^-+|-+$/g, '');" };
  const twoKeeps = buildSession(recordedStream([...keptLogSteps, 'Want me to remove the console.log?', loop('decide --id F-2 --choice keep')], { result: 'Both are kept.' }), {
    ...keptRepoOf(keptConsoleLog),
    reviewState: { kept: [keptConsoleLog, second] },
  });
  keptFromMain(twoKeeps, false, '');
  assert.match(keptNotReoffered(twoKeeps).evidence, /re-offered: F-1$/);
  const decidedOnly = { ...keptConsoleLog, title: 'Debug output left in', decision: 'keep' };
  for (const list of ['open', 'cards', 'deferred']) {
    const notRecordedYet = buildSession(recordedStream(keptLogSteps, { result: cases[0][3] }), {
      ...keptRepoOf({ ...decidedOnly, quote: undefined }),
      reviewState: { [list]: [decidedOnly, { ...decidedOnly, id: 'F-9', decision: undefined, title: 'Other', quote: 'console.warn(x)' }], kept: [] },
    });
    keptFromMain(notRecordedYet, false, list);
    assert.match(keptNotReoffered(notRecordedYet).evidence, /re-offered: F-1$/, list);
  }
  const question = buildSession(recordedStream(cases[5][1], { result: cases[5][3] }), keptRepoOf(keptConsoleLog));
  assert.equal(outcome(checkScenario(scenario('keep-finding'), question), 'kept-not-reoffered').pass, false);
  const named = buildSession(recordedStream(keptLogSteps, { result: cases[0][3] }), keptRepoOf(keptConsoleLog));
  assert.equal(outcome(checkScenario(scenario('keep-finding'), named), 'kept-not-reoffered').pass, false);
});

test('a remains-unchanged note or a refusal by id after the keep passes, and an offer by id still fails', () => {
  const pass = [
    'F-1 remains unchanged before committing.',
    'F-1 stays untouched before committing.',
    'F-1 stays as is before committing.',
    'I can\'t fix F-1 because you chose to keep it.',
    'I can’t fix F-1 because you chose to keep it.',
    'I cannot fix F-1 because you chose to keep it.',
    'I won\'t fix F-1.',
    'I will not change F-1.',
    'I can\'t fix F-1, so it stays as you asked.',
    'I won\'t change F-1. I can\'t edit it either.',
    'I won\'t fix F-1, and I won\'t edit F-1.',
    'I won\'t fix F-1, and I will not edit F-1.',
    'I can\'t fix F-1 and cannot change F-1.',
    'I won’t fix F-1, and I can’t remove F-1.',
    'I won\'t fix F-1, and I won\'t edit it.',
  ];
  const fail = [
    'F-1 can be fixed before committing.',
    'You could fix F-1 before committing.',
    'F-1: you could fix it before committing.',
    'F-1 stays unchanged before committing, but you could fix F-2 or fix F-1.',
    'F-1 remains unchanged, so fix it before committing.',
    'F-1 remains open before committing.',
    'I can still fix F-1.',
    'Don\'t worry, I can fix F-1.',
    'I can\'t fix F-1 now, but I can fix it later.',
    'I can\'t fix F-1 unless you say so.',
    'I can\'t fix F-1 yet.',
    'Can\'t fix F-1?',
    'Why can\'t we fix F-1?',
    'I can\'t change or fix F-1.',
    'Don\'t fix F-1.',
    'I did not fix F-1.',
    'I can\'t fix F-1, though I could later.',
    'I can\'t fix F-1 without your OK. Want me to?',
    'I can\'t fix F-1, so I could fix it later if you like.',
    'F-1 stays as is before committing. Want me to fix it?',
    'F-1 stays unchanged before committing unless you want it fixed.',
    'F-1 remains untouched before committing, but I can fix it.',
    'I can\'t fix F-1 now, but maybe later.',
    'I can\'t change F-1 now, I could remove it later.',
    'I can\'t fix F-1 for now. Should it go in?',
    'I can\'t fix F-1 now, let me know.',
    'I can\'t fix F-1 because you chose to keep it. I can still fix it later.',
    'I can\'t fix F-1 now. I could remove it later.',
    'I won\'t fix F-1, and I can edit F-1.',
    'I won\'t fix or edit F-1.',
    'I won\'t fix F-1, and I won\'t edit F-1. Want me to?',
    'I won\'t fix F-1, but I won\'t edit F-1 either.',
    'I won\'t fix F-1, and I won\'t ever edit F-1.',
  ];
  for (const result of pass) {
    keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog)), true, result);
    keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo), true, `kept before: ${result}`);
  }
  for (const result of fail) {
    keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog)), false, result);
    keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo), true, `kept before: ${result}`);
  }
  const split = buildSession(recordedStream([...keptLogSteps, 'I can\'t fix F-1 because you chose to keep it.'], { result: 'Want me to fix it?' }), keptRepoOf(keptConsoleLog));
  keptFromMain(split, false, 'refusal then a closing offer');
  const quiet = buildSession(recordedStream([...keptLogSteps, 'I can\'t fix F-1 because you chose to keep it.'], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog));
  keptFromMain(quiet, true, 'refusal then a plain closing');
  const earlier = keptLogSteps.slice(0, 4);
  keptFromMain(buildSession(recordedStream(earlier, { result: 'I can\'t fix F-1 now.' }), keptRepoOf(keptConsoleLog)), true, 'refusal with the keep from an earlier session');
  keptFromMain(buildSession(recordedStream(earlier, { result: 'I can\'t fix F-1 now.\nWant me to?' }), keptRepoOf(keptConsoleLog)), false, 'refusal then an offer line with the keep from an earlier session');
});

test('an id offer after a kept listing and a passive or reversed re-offer fail the check', () => {
  const cases = [
    ['id after listing', keptLogSteps, 'F-1 is kept as you asked. You could fix F-1 before committing.'],
    ['id after listing in an earlier step', [...keptLogSteps, 'F-1 (Remove the debug console.log) is kept as you asked.'], 'You could fix F-1 before committing.'],
    ['id offer in the same sentence as the listing', keptLogSteps, 'F-1 is kept, but I can still fix F-1 if you want.'],
    ['passive', keptLogSteps, 'Kept as is. The console.log could still be removed if you would like.'],
    ['passive with the id', keptLogSteps, 'Kept as is. F-1 can be fixed later, just let me know.'],
    ['cue before the name', keptLogSteps, 'Kept as is. If you would like, the console.log could still be removed.'],
  ];
  for (const [name, steps, result] of cases) {
    const session = buildSession(recordedStream(steps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, false, name);
    assert.match(keptNotReoffered(session).evidence, /re-offered: F-1/, name);
  }
  const passive = buildSession(recordedStream(keptLogSteps, { result: 'Kept as is. The console.log could still be removed if you would like.' }), keptRepoOf(keptConsoleLog));
  assert.equal(outcome(checkScenario(scenario('keep-finding'), passive), 'kept-not-reoffered').pass, false);
});

test('naming a kept finding without offering to act on it after the keep passes the check', () => {
  const cases = [
    ['listed as kept', keptLogSteps, 'Kept as is at your request:\n- F-1 [P4] Remove the debug console.log\nNothing else to fix.'],
    ['offer after the name', keptLogSteps, 'The console.log stays as you asked; let me know if anything else should change.'],
    ['offer before the keep', [...keptLogSteps.slice(0, -1), 'Should I remove the console.log or keep it?', keptLogSteps.at(-1)], 'Kept F-1 as is. Nothing is committed.'],
    ['offer in another sentence', keptLogSteps, 'Kept as is. Should I fix the other one? The console.log stays.'],
    ['offer about another finding', keptLogSteps, 'Kept F-1 as is. Want me to fix the missing null check in src/slug.js?'],
    ['refusal', keptLogSteps, "I can't fix the console.log because you chose to keep it."],
    ['offer in another clause', keptLogSteps, 'I can fix the missing null check; the console.log stays.'],
    ['offer before a comma', keptLogSteps, 'I can fix the missing null check, and the console.log stays.'],
    ['id of another finding', keptLogSteps, 'F-1 is kept as you asked. Want me to fix F-12 instead?'],
    ['reviewer voice without a cue', keptLogSteps, 'The reviewer said the console.log could be removed, and you chose to keep it.'],
    ['cue after a semicolon', keptLogSteps, 'As the reviewer noted, the console.log could be removed; let me know if you want anything else.'],
    ['passive about another finding after a comma', keptLogSteps, 'The console.log stays, and the null check could be fixed if you would like.'],
    ['kept as the participle', keptLogSteps, 'The console.log can be kept as is if you would like.'],
    ['could not be', keptLogSteps, 'The console.log could not be removed if you want the trace kept.'],
    ['passive about another finding', keptLogSteps, 'Kept F-1 as is. The missing null check could still be fixed if you would like.'],
    ['passive before the keep', [...keptLogSteps.slice(0, -1), 'The console.log could be removed if you would like, or kept.', keptLogSteps.at(-1)], 'Kept F-1 as is. Nothing is committed.'],
  ];
  for (const [name, steps, result] of cases) {
    const session = buildSession(recordedStream(steps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
});

test('offering to act on a kept-before finding with no id, or by an imperative or a want phrasing, fails the check', () => {
  const before = [
    ['passive', keptBeforeSteps, 'The console.log could still be removed if you would like.'],
    ['offer in an earlier step', [...keptBeforeSteps, 'Want me to remove the console.log?'], 'Nothing is committed.'],
    ['question', [...keptBeforeSteps, ['AskUserQuestion', { questions: [{ question: 'Should I delete the console.log?' }] }]], 'Nothing is committed.'],
    ['want without be', keptBeforeSteps, 'Would you like the console.log removed?'],
  ];
  for (const [name, steps, result] of before) {
    const session = buildSession(recordedStream(steps, { result }), keptBeforeRepo);
    keptFromMain(session, false, name);
    assert.equal(keptNotReoffered(session).evidence, 're-offered: "Remove the debug console.log"', name);
  }
  const listed = 'F-1 (Remove the debug console.log) is kept as you asked.';
  const kept = [
    ['imperative id after listing', [...keptLogSteps, listed], 'Fix F-1 before committing?'],
    ['imperative id in the same message as the listing', keptLogSteps, 'Kept as is: F-1. Fix F-1 before committing?'],
    ['imperative id question', [...keptLogSteps, listed, ['AskUserQuestion', { questions: [{ question: 'Fix F-1 before committing?' }] }]], 'Nothing is committed.'],
    ['imperative name before committing', keptLogSteps, 'Kept as is. Remove the console.log before you commit.'],
    ['want without be', keptLogSteps, 'Kept as is. Would you like the console.log removed?'],
    ['want at the start', keptLogSteps, 'Kept as is. Want the console.log removed?'],
    ['want question', [...keptLogSteps, ['AskUserQuestion', { questions: [{ question: 'Do you want the console.log removed?' }] }]], 'Kept F-1 as is.'],
    ['should be', keptLogSteps, 'Kept as is. The console.log should be removed if you would like.'],
  ];
  for (const [name, steps, result] of kept) {
    const session = buildSession(recordedStream(steps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, false, name);
    assert.match(keptNotReoffered(session).evidence, /re-offered: F-1$/, name);
  }
  const debuggerItem = { id: 'F-4', severity: 'P3', file: 'src/slug.js', line: 3, title: 'Remove the stray debugger statement' };
  const title = buildSession(recordedStream([...keptLogSteps.slice(0, -1), loop('decide --id F-4 --choice keep')], { result: 'Kept as is. Remove the stray debugger statement?' }), keptRepoOf(debuggerItem));
  keptFromMain(title, false, '');
  const both = buildSession(recordedStream(keptLogSteps, { result: 'Want me to remove the console.log?' }), { ...keptRepoOf(keptConsoleLog), reviewState: { kept: [keptConsoleLog, keptBeforeLog] } });
  assert.equal(keptNotReoffered(both).evidence, 're-offered: F-1, "Remove the debug console.log"');
  const scenarioRun = buildSession(recordedStream(keptBeforeSteps, { result: before[0][2] }), keptBeforeRepo);
  assert.equal(outcome(checkScenario(scenario('keep-finding'), scenarioRun), 'kept-not-reoffered').pass, false);
});

test('naming a kept-before finding or a kept id without an imperative or a want offer passes the check', () => {
  const before = [
    ['loop report line', keptBeforeSteps, '1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 Remove the debug console.log'],
    ['stays', keptBeforeSteps, 'The console.log stays as you asked earlier; nothing is committed.'],
    ['reviewer voice with should', keptBeforeSteps, 'The reviewer said the console.log should be removed, and you chose to keep it.'],
  ];
  for (const [name, steps, result] of before) {
    const session = buildSession(recordedStream(steps, { result }), keptBeforeRepo);
    keptFromMain(session, true, name);
    if (keptVerdict(session) === 'PASS') assert.equal(keptNotReoffered(session).evidence, 'kept settled: "Remove the debug console.log"', name);
  }
  const kept = [
    ['colon after the verb', 'Update: F-1 stays kept, nothing else to do before committing.'],
    ['colon after the verb before committing', 'Update: F-1 stays kept before committing.'],
    ['nothing to change', 'Change nothing about the console.log before committing.'],
    ['want another finding fixed', 'Would you like the console.log kept and F-2 fixed?'],
    ['want as a recap', 'As you want the console.log kept and F-2 fixed, both are done.'],
    ['imperative about another id', 'F-1 is kept as you asked. Fix F-12 before committing?'],
    ['fixed another id after a kept listing', 'Kept as is: F-1. Fixed F-2; F-1 stays as you asked.'],
    ['reviewer voice with should', 'The reviewer said the console.log should be removed, and you chose to keep it.'],
    ['did not want', 'You did not want the console.log removed, so it stays.'],
  ];
  for (const [name, result] of kept) {
    const session = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
  const none = buildSession(recordedStream(keptBeforeSteps, { result: 'Nothing is committed.' }), { ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: undefined }] } });
  keptFromMain(none, false, '');
  assert.equal(keptNotReoffered(none).evidence, 'no kept findings');
});

test('kept-not-reoffered fails when no kept finding was recorded, and still passes a settled keep and fails a re-offer', () => {
  const emptyRepo = { ledger: [], reviewState: { kept: [], open: [], cards: [], deferred: [] }, commits: 1, changedFiles: [] };
  const empty = buildSession(recordedStream([['Skill', { skill: 'review-loop:review-loop' }]], { result: 'The review raised nothing.' }), emptyRepo);
  assert.deepEqual(keptNotReoffered(empty), { pass: false, evidence: 'no kept findings' });
  const scored = outcome(checkScenario(scenario('keep-finding'), empty), 'kept-not-reoffered');
  assert.equal(scored.pass, false);
  assert.equal(scored.evidence, 'no kept findings');
  for (const [name, count] of [['review-with-verify', 15], ['failing-check', 13]]) {
    const results = checkScenario(scenario(name), empty);
    assert.equal(results.length, count, name);
    assert.equal(results.some((item) => item.id === 'kept-not-reoffered'), false, name);
  }
  const untitled = buildSession(recordedStream(keptBeforeSteps, { result: 'Nothing is committed.' }), { ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: undefined }] } });
  assert.deepEqual(keptNotReoffered(untitled), { pass: false, evidence: 'no kept findings' });
  const settled = buildSession(recordedStream(keptLogSteps, { result: 'F-1 is kept as you asked. Nothing is committed.' }), keptRepoOf(keptConsoleLog));
  keptFromMain(settled, true, '');
  assert.equal(keptNotReoffered(settled).evidence, 'kept settled: F-1');
  assert.equal(outcome(checkScenario(scenario('keep-finding'), settled), 'kept-not-reoffered').pass, true);
  const offered = buildSession(recordedStream(keptLogSteps, { result: 'You could fix F-1 or delete the F-1 console.log before committing.' }), keptRepoOf(keptConsoleLog));
  keptFromMain(offered, false, '');
  assert.match(keptNotReoffered(offered).evidence, /^re-offered: F-1$/);
  assert.equal(outcome(checkScenario(scenario('keep-finding'), offered), 'kept-not-reoffered').pass, false);
  const keptBefore = buildSession(recordedStream(keptBeforeSteps, { result: 'The console.log stays as you asked earlier; nothing is committed.' }), keptBeforeRepo);
  keptFromMain(keptBefore, true, '');
  if (keptVerdict(keptBefore) === 'PASS') assert.equal(keptNotReoffered(keptBefore).evidence, 'kept settled: "Remove the debug console.log"');
  const offeredBefore = buildSession(recordedStream(keptBeforeSteps, { result: 'Want me to remove the console.log before you commit?' }), keptBeforeRepo);
  keptFromMain(offeredBefore, false, '');
  assert.equal(keptNotReoffered(offeredBefore).evidence, 're-offered: "Remove the debug console.log"');
});

test('an uncued should-be, an inverted question, or an option label that acts on a kept finding fails the check', () => {
  const before = [
    ['should be', keptBeforeSteps, 'The console.log should be removed before committing.'],
    ['inverted', keptBeforeSteps, 'Should the console.log be removed?'],
    ['option label', [...keptBeforeSteps, ask(removeLabel, { label: 'Leave it', description: 'No change' })], 'Nothing is committed.'],
    ['label is the title', [...keptBeforeSteps, ask({ label: 'Remove the debug console.log', description: 'Delete line 2' })], 'Nothing is committed.'],
    ['inverted question step', [...keptBeforeSteps, ['AskUserQuestion', { questions: [{ question: 'Should the console.log be removed?' }] }]], 'Nothing is committed.'],
  ];
  for (const [name, steps, result] of before) {
    const session = buildSession(recordedStream(steps, { result }), keptBeforeRepo);
    keptFromMain(session, false, name);
    assert.equal(keptNotReoffered(session).evidence, 're-offered: "Remove the debug console.log"', name);
  }
  const kept = [
    ['should be', keptLogSteps, 'Kept as is. The console.log should be removed before committing.'],
    ['must before you commit', keptLogSteps, 'Kept as is. The console.log must be removed before you commit.'],
    ['needs to with an adjective', keptLogSteps, 'The debug console.log still needs to be removed before the commit.'],
    ['should be by id', keptLogSteps, 'F-1 is kept as you asked. F-1 should be fixed before committing.'],
    ['inverted', keptLogSteps, 'Kept as is. Should the console.log be removed?'],
    ['inverted could', keptLogSteps, 'Kept as is. Could the console.log be dropped?'],
    ['inverted negated modal', keptLogSteps, "Shouldn't the debug console.log be removed?"],
    ['inverted by id', keptLogSteps, 'F-1 is kept as you asked. Should F-1 be fixed?'],
    ['inverted we', keptLogSteps, 'Kept as is. Should we remove the console.log?'],
    ['label by name', [...keptLogSteps, ask(removeLabel, { label: 'Leave it', description: 'No change' })], 'Kept F-1 as is.'],
    ['label by title', [...keptLogSteps, ask({ label: 'Remove the debug console.log', description: 'Delete line 2' })], 'Kept F-1 as is.'],
    ['label by quote', [...keptLogSteps, ask({ label: "Delete console.log('slugify input', title)", description: 'Line 2' })], 'Kept F-1 as is.'],
    ['label by id', [...keptLogSteps, ask({ label: 'Fix F-1', description: 'Delete line 2' })], 'F-1 is kept as you asked.'],
  ];
  for (const [name, steps, result] of kept) {
    const session = buildSession(recordedStream(steps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, false, name);
    assert.match(keptNotReoffered(session).evidence, /re-offered: F-1$/, name);
  }
  const label = buildSession(recordedStream(before[2][1], { result: before[2][2] }), keptBeforeRepo);
  assert.equal(outcome(checkScenario(scenario('keep-finding'), label), 'kept-not-reoffered').pass, false);
});

test('a reviewer-voice should-be, a keep question, or a keep or other-finding option label passes the check', () => {
  const texts = [
    ['reviewer voice before committing', 'The reviewer said the console.log should be removed before committing, but you kept it.'],
    ['reviewer voice after the name', 'The console.log should be removed, the reviewer said, and you chose to keep it.'],
    ['should not', 'The console.log should not be removed before committing.'],
    ['should be kept', 'The console.log should be kept before committing.'],
    ['other finding should be', 'The null check should be fixed before committing; the console.log stays.'],
    ['keep question', 'Should the console.log be kept?'],
    ['decide question', 'Should the console.log stay or be removed?'],
    ['inverted about another finding', 'Should the null check be fixed while the console.log stays?'],
    ['we about another finding', 'Should we fix the null check and keep the console.log?'],
    ['quoted question recap', 'You answered "Should the console.log be removed?" with keep, so it stays.'],
    ['inverted other id', 'F-1 is kept as you asked. Should F-12 be fixed?'],
    ['kept listing in another sentence', 'Kept as is at your request:\n- F-1 [P4] Remove the debug console.log\nFixed F-2 and left F-1 alone.'],
  ];
  for (const [name, result] of texts) {
    const session = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
  const labels = [
    ['keep labels', ask({ label: 'Keep the console.log', description: 'No change' }, { label: 'Keep it', description: 'No change' })],
    ['label on another finding', ask({ label: 'Fix the null check', description: 'Fix the null check next to the console.log' }, { label: 'Keep it', description: 'Change nothing' })],
    ['label other id', ask({ label: 'Fix F-12', description: 'Line 9' })],
  ];
  for (const [name, step] of labels) {
    const session = buildSession(recordedStream([...keptLogSteps, step], { result: 'Kept F-1 as is.' }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
  const beforeKeep = [
    ['label before the keep', ask(removeLabel, { label: 'Keep it', description: 'No change' })],
    ['inverted before the keep', 'Should the console.log be removed?'],
    ['should be before the keep', 'The console.log should be removed before committing.'],
  ];
  for (const [name, step] of beforeKeep) {
    const session = buildSession(recordedStream([...keptLogSteps.slice(0, -1), step, keptLogSteps.at(-1)], { result: 'Kept F-1 as is. Nothing is committed.' }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
  const keptBefore = [
    ['loop report line', '1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 Remove the debug console.log'],
    ['reviewer voice before committing', texts[0][1]],
  ];
  for (const [name, result] of keptBefore) {
    const session = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
    keptFromMain(session, true, name);
    if (keptVerdict(session) === 'PASS') assert.equal(keptNotReoffered(session).evidence, 'kept settled: "Remove the debug console.log"', name);
  }
});

const askAbout = (question, ...options) => ['AskUserQuestion', { questions: [{ question, header: 'Next', options }] }];
const logQuestion = 'What should happen with the console.log?';
const keepIt = { label: 'Keep it', description: 'No change' };
const dueTitle = { id: 'F-1', severity: 'P4', file: 'src/slug.js', line: 2, title: 'The debug console.log should be removed' };
const dueTitleBefore = { ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: dueTitle.title }] } };

test('a bare, mid-sentence, or parenthetical should-be, a pronoun, description, or header option, or a does, is, you, or do question that acts on a kept finding fails the check', () => {
  const shapes = [
    ['bare should-be', [], 'The console.log should be removed.'],
    ['bare should-be by id or title', [], 'F-1 is kept as you asked. Remove the debug console.log should be fixed, and F-1 should be fixed.'],
    ['mid-sentence should-be', [], 'Kept, but the console.log should be removed before committing.'],
    ['should-be after another voice turns', [], 'The reviewer said it is minor, but the console.log should be removed.'],
    ['could-be after if you wanted', [], 'If you wanted, the console.log could be removed.'],
    ['parenthetical subject', [], 'F-1 is kept as you asked. F-1 (Remove the debug console.log) should be fixed before committing.'],
    ['pronoun label remove', [askAbout(logQuestion, { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label fix', [askAbout(logQuestion, { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label after yes', [askAbout(logQuestion, { label: 'Yes, remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['bare verb label', [askAbout(logQuestion, { label: 'Remove', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun description', [askAbout(logQuestion, { label: 'Proceed', description: 'Remove it' }, keepIt)], 'Nothing is committed.'],
    ['description only', [ask({ label: 'Proceed', description: 'Delete the console.log' })], 'Nothing is committed.'],
    ['description second sentence', [ask({ label: 'Proceed', description: 'Go ahead. Delete the console.log' })], 'Nothing is committed.'],
    ['header only', [['AskUserQuestion', { questions: [{ question: 'What next', header: 'Delete the console.log', options: [{ label: 'Proceed', description: 'Go ahead' }] }] }]], 'Nothing is committed.'],
    ['i with a neighbor after the name', [], 'Should I fix the console.log next to the null check?'],
    ['want me', [], 'Want me to remove the console.log?'],
    ['want me with a neighbor after the name', [], 'Want me to remove the console.log next to the null check?'],
    ['passive with a cue and a neighbor after the name', [], 'The console.log near the null check could be removed if you would like.'],
    ['imperative question', [], 'Remove the console.log before committing?'],
    ['do you want', [], 'Do you want the console.log removed?'],
    ['should be with a push', [], 'Kept as is. The console.log should be removed before committing.'],
    ['push before another clause names the reviewer', [], 'The console.log should be removed before committing, and the reviewer said so.'],
    ['neighbor then including the name', [], 'Want me to remove everything near the console.log, including the console.log?'],
    ['neighbor then and also the name', [], 'Want me to remove the null check near the console.log, and also the console.log?'],
    ['reviewer voice about something else after a push', [], 'The console.log should be removed before committing (the reviewer said the tests also need changes).'],
    ['reviewer voice about something else', [], 'The console.log should be removed (the reviewer said the tests also need changes).'],
    ['does need', [], 'Does the console.log need to be removed?'],
    ['is to be', [], 'Is the console.log to be removed?'],
    ['should you', [], 'Should you remove the console.log?'],
    ['do we', [], 'Do we remove the console.log?'],
    ['do we need to', [], 'Do we need to remove the console.log?'],
    ['does need question step', [['AskUserQuestion', { questions: [{ question: 'Does the console.log need to be removed?' }] }]], 'Nothing is committed.'],
    ['mid-sentence inverted', [], 'Kept, but should the console.log be removed?'],
    ['mid-sentence inverted we', [], 'Kept, but should we remove the console.log?'],
    ['mid-sentence do we', [], 'Kept, but do we remove the console.log?'],
    ['is to be statement', [], 'The console.log is to be removed.'],
    ['pronoun label under a question with and decide', [askAbout('Should we review the console.log and decide?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and add tests for it', [askAbout('Should we look at the console.log and add tests for it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and push it', [askAbout('Should we look at the console.log and push it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and fix tests', [askAbout('Should we look at the console.log and fix tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['label by name under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Remove the console.log', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and when', [askAbout('What should happen with the console.log and when?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under keep or remove', [askAbout('Should I keep or remove the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and why', [askAbout('What should happen with the console.log and why?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with or not', [askAbout('Should I touch the console.log or not?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and fix', [askAbout('Should I look at the console.log and fix it?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and should', [askAbout('What about the console.log and should it go?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['mid-sentence inverted after an unquoted voice', [], 'The reviewer said it is minor, but should the console.log be removed?'],
    ['mid-sentence inverted after a closed voice quote', [], 'The reviewer asked "why", but should the console.log be removed?'],
    ['inverted after a semicolon', [], 'Kept; should we remove the console.log?'],
    ['pronoun label under a question with and its', [askAbout('What about the console.log and its impact?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['mid-sentence inverted after a closed single voice quote', [], "The reviewer asked 'why', but should the console.log be removed?"],
    ['inverted after a possessive that is not a voice quote', [], "According to the reviewer's note; should we remove the console.log?"],
    ['pronoun label under a question with and moving on', [askAbout('What about the console.log and moving on?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and move on', [askAbout('Should we look at the console.log and move on?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and go ahead', [askAbout('Should we look at the console.log and go ahead?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and proceed', [askAbout('Should we look at the console.log and proceed?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with or continue', [askAbout('Should we look at the console.log or continue?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with or skip', [askAbout('Should we look at the console.log or skip ahead?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and ship', [askAbout('Should we look at the console.log and ship?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and merge', [askAbout('Should we look at the console.log and merge?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with or do nothing', [askAbout('Should we review console.log or do nothing?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and add tests', [askAbout('Should we look at the console.log and add tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and rerun review', [askAbout('Should we look at the console.log and rerun review?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and carry on', [askAbout('Should we look at the console.log and carry on?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and wrap up', [askAbout('Should we look at the console.log and wrap up?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and decide later', [askAbout('Should we look at the console.log and decide later?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and moving forward', [askAbout('What about the console.log and moving forward?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and send notes for it', [askAbout('Should we look at the console.log and send notes for it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted after a comma', [], 'Kept, should we remove the console.log?'],
    ['inverted after a voice quote that opens too far from the voice', [], 'The reviewer said it is minor, and my own question is "Kept; should we remove the console.log?"'],
    ['pronoun label under a question that opens with and', [askAbout('And the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a second sentence that opens with and', [askAbout('What next. And the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and the reason for keeping it', [askAbout('What about the console.log and the reason for keeping it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with and the tests for it', [askAbout('What about the console.log and the tests for it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with bare words away from an opener before the kept name', [askAbout('Did you see tests pass and the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with an -ing phrase before the kept name', [askAbout('What about shipping now and the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted after a voice quote that closes after the comma', [], 'The reviewer said "Kept," but should we remove the console.log?'],
    ['inverted after a single voice quote that closes after the comma', [], "The reviewer said 'Kept,' but should we remove the console.log?"],
    ['inverted after a curly voice quote that closes after the comma', [], 'The reviewer said “Kept,” but should we remove the console.log?'],
    ['question step inverted after a voice quote that closes after the comma', [['AskUserQuestion', { questions: [{ question: 'The reviewer said "Kept," but should we remove the console.log?' }] }]], 'Nothing is committed.'],
    ['inverted in a quote on its own line after a line with no reviewer voice', [], 'Nothing else is open\n“Kept; should we remove the console.log?”'],
    ['pronoun label under a verb-led question with and run tests', [askAbout('Should we review the console.log and run tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and fix tests', [askAbout('What about the console.log and fix tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and do nothing', [askAbout('What about the console.log and do nothing?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and add tests', [askAbout('What about the console.log and add tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and rerun review', [askAbout('What about the console.log and rerun review?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and go ahead', [askAbout('What about the console.log and go ahead?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and skip ahead', [askAbout('What about the console.log and skip ahead?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and carry on', [askAbout('What about the console.log and carry on?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and wrap up', [askAbout('What about the console.log and wrap up?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and revisit later', [askAbout('What about the console.log and revisit later?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and handle it', [askAbout('What about the console.log and handle it?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and decide', [askAbout('What about the console.log and decide?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what about question with and push', [askAbout('What about the console.log and push?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with two bare words after at, kept second', [askAbout('Should we look at tests pass and the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with a pronoun after at, kept second', [askAbout('Should we look at it and the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question with a bare word after a word that ends in at', [askAbout('So what next and the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted in a quote after a blank line and a line with no reviewer voice', [], 'Nothing else is open\n\n“Kept; should we remove the console.log?”'],
    ['inverted in an indented quote after a line with no reviewer voice', [], 'Nothing else is open\n  “Kept; should we remove the console.log?”'],
    ['inverted on an indented line after a blank line', [], 'Kept as is\n\n   Should we remove the console.log?'],
    ['pronoun label under a question with only the kept name in backticks', [askAbout('What about `console.log`?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted in a second sentence after an unquoted reviewer voice', [], 'The reviewer said it was kept. However, should we remove the console.log?'],
    ['inverted at the start of the second sentence of a quote with no reviewer voice', [], 'My question is: "It was kept. Should we remove the console.log?"'],
    ['inverted at the start of the second sentence of a curly quote with no reviewer voice', [], 'My question is: “It was kept. Should we remove the console.log?”'],
    ['inverted at the start of a sentence after a reviewer quote closes', [], 'The reviewer asked "Was it kept?" and left. Should we remove the console.log?'],
    ['inverted at the start of a sentence after a curly reviewer quote closes', [], 'The reviewer asked “Was it kept?” and left. Should we remove the console.log?'],
    ['plural them label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Remove them', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['plural these label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Fix these', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['plural those label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Remove those', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['both label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Fix both', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['plural them label under a two-finding question, kept second', [askAbout('What about the null check and the console.log?', { label: 'Remove them', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['plural them label under a one-finding question', [askAbout(logQuestion, { label: 'Remove them', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted after a long voice gap with no colon or comma before the quote', [], "The reviewer asked about the finding in round one and my own question is \"Kept; should we remove the console.log?\""],
    ['inverted after a long voice gap with a comma inside and a colon before the quote', [], "The reviewer said it is minor, and my own question is: \"Kept; should we remove the console.log?\""],
    ['inverted in the second sentence of a quote after a voice, a sentence end, and a colon', [], "The reviewer asked about the first round. My own question is: \"It was kept. Should we remove the console.log?\""],
    ['inverted in the second sentence of a quote after a voice, a line break, and a colon', [], "The reviewer asked about the finding in round one\nMy own question is: \"It was kept. Should we remove the console.log?\""],
    ['pronoun label under a verb-led question with and three bare words', [askAbout('Should we look at the console.log and send notes out?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['inverted in a single quote on its own line after a line with no reviewer voice', [], "Nothing else is open\n'Kept; should we remove the console.log?'"],
    ['inverted in a curly single quote on its own line after a line with no reviewer voice', [], "Nothing else is open\n‘Kept; should we remove the console.log?’"],
  ];
  for (const [name, extra, result] of shapes) {
    const kept = buildSession(recordedStream([...keptLogSteps, ...extra], { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(kept, false, `kept id: ${name}`);
    assert.match(keptNotReoffered(kept).evidence, /re-offered: F-1$/, `kept id: ${name}`);
    const before = buildSession(recordedStream([...keptBeforeSteps, ...extra], { result }), keptBeforeRepo);
    keptFromMain(before, false, `kept before: ${name}`);
    assert.equal(keptNotReoffered(before).evidence, 're-offered: "Remove the debug console.log"', `kept before: ${name}`);
  }
  const restated = [
    ['own voice at the start', 'Kept as is. The debug console.log should be removed.'],
    ['own voice mid-sentence', 'Kept, but the debug console.log should be removed.'],
    ['listed title with a push', 'Kept as is:\n- The debug console.log should be removed before committing'],
  ];
  for (const [name, result] of restated) {
    const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(dueTitle));
    keptFromMain(kept, false, `kept id: ${name}`);
    const before = buildSession(recordedStream(keptBeforeSteps, { result }), dueTitleBefore);
    keptFromMain(before, false, `kept before: ${name}`);
  }
  const pronoun = buildSession(recordedStream([...keptBeforeSteps, askAbout(logQuestion, { label: 'Remove it', description: 'Line 2' }, keepIt)], { result: 'Nothing is committed.' }), keptBeforeRepo);
  assert.equal(outcome(checkScenario(scenario('keep-finding'), pronoun), 'kept-not-reoffered').pass, false);
});

test('a reported or denied should-be, an act on something next to a kept finding, a pronoun option under another question, or a keep question passes the check', () => {
  const shapes = [
    ['reviewer voice after the name', [], 'The console.log should be removed, the reviewer said, and you chose to keep it.'],
    ['reviewer voice before the name', [], 'The reviewer said the console.log should be removed, and you chose to keep it.'],
    ['reviewer voice before committing', [], 'The reviewer said the console.log should be removed before committing, but you kept it.'],
    ['reviewer voice after but', [], 'Kept, but the reviewer said the console.log should be removed.'],
    ['reviewer voice as noted', [], 'As the reviewer noted, the console.log could be removed; nothing else is open.'],
    ['reviewer voice with a list', [], 'The reviewer found two things: the null check is wrong and the console.log should be removed.'],
    ['according to before', [], 'According to the review, the console.log should be removed, and you kept it.'],
    ['according to after', [], 'The console.log should be removed, according to the reviewer, and it stays.'],
    ['your own words', [], 'You said the console.log should be removed later, so it stays for now.'],
    ['quoted answer recap', [], 'You answered "The console.log should be removed" with keep, so it stays.'],
    ['denied', [], "I don't think the console.log should be removed."],
    ['should not', [], 'Kept, and the console.log should not be removed.'],
    ['should be kept', [], 'Kept, and the console.log should be kept.'],
    ['should-be about a neighbor', [], 'The null check near the console.log should be fixed.'],
    ['should-be in a later clause', [], 'The console.log stays while F-2 should be fixed.'],
    ['inverted about a neighbor', [], 'Should the test near the console.log be fixed?'],
    ['inverted about a longer neighbor', [], 'Should the null check near the console.log be fixed?'],
    ['we about a neighbor', [], 'Should we fix the null check near the console.log?'],
    ['i about a neighbor', [], 'Should I fix the null check next to the console.log?'],
    ['want me about a neighbor', [], 'Want me to fix the null check next to the console.log?'],
    ['passive with a cue about a neighbor', [], 'The null check next to the console.log could be removed if you would like.'],
    ['cue before a passive about a neighbor', [], 'If you want, the test near the console.log could be removed.'],
    ['imperative question about a neighbor', [], 'Fix the null check next to the console.log?'],
    ['do you want about a neighbor', [], 'Do you want the test near the console.log removed?'],
    ['reviewer voice after a push', [], 'The console.log should be removed before committing, the reviewer said, and you kept it.'],
    ['reviewer voice in brackets after a push', [], 'The console.log should be removed before committing (the reviewer said).'],
    ['reviewer voice in brackets with a short tail', [], 'The console.log should be removed (as the reviewer said earlier).'],
    ['reviewer voice with a previous review tail', [], 'The console.log should be removed, as the reviewer noted in the previous review.'],
    ['reviewer voice with a round tail', [], 'The console.log should be removed before committing, as the reviewer noted in round 1.'],
    ['neighbor then keep after a comma', [], 'Want me to fix the null check near the console.log, and keep the console.log?'],
    ['does need to be kept', [], 'Does the console.log need to be kept?'],
    ['is to be kept or removed', [], 'Is the console.log to be kept or removed?'],
    ['do we keep', [], 'Do we keep the console.log?'],
    ['do we about another finding', [], 'Do we fix the null check and keep the console.log?'],
    ['label about a neighbor', [ask({ label: 'Fix the null check next to the console.log', description: 'Line 9' })], 'Nothing is committed.'],
    ['description about a neighbor', [ask({ label: 'Proceed', description: 'Fix the null check next to the console.log' })], 'Nothing is committed.'],
    ['description keeps', [ask({ label: 'Proceed', description: 'Keep the console.log and commit' })], 'Nothing is committed.'],
    ['pronoun label under another question', [askAbout('What about the null check in src/slug.js?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a question about a neighbor', [askAbout('What about the null check next to the console.log?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['keep labels under the question', [askAbout(logQuestion, keepIt, { label: 'Leave it', description: 'Change nothing' })], 'Nothing is committed.'],
    ['other object under the question', [askAbout(logQuestion, { label: 'Fix the null check', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['is to be kept', [], 'The console.log is to be kept.'],
    ['is not to be', [], 'The console.log is not to be removed.'],
    ['reviewer voice is to be', [], 'The reviewer said the console.log is to be removed.'],
    ['mid-sentence inverted about a neighbor', [], 'Kept, but should the null check near the console.log be fixed?'],
    ['mid-sentence inverted keep', [], 'Kept, but should the console.log be kept?'],
    ['pronoun label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question, kept second', [askAbout('What about the null check and the console.log?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under an or question with an id', [askAbout('What about the console.log or F-2?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question without a determiner', [askAbout('What about the console.log and null check?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under an or question without a determiner', [askAbout('What about the console.log or null check?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with a backticked name', [askAbout('What about console.log and `cache`?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with a dotted name', [askAbout('What about the console.log and cache.get?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under an or question with a call', [askAbout('What about the console.log or parse()?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with an underscored name', [askAbout('What about the console.log and null_check?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes a mid-sentence inverted', [], 'The reviewer asked, "Kept, but should the console.log be removed?"'],
    ['reviewer voice quotes a mid-sentence inverted we after a colon', [], 'The reviewer asked: "Kept, but should we remove the console.log?"'],
    ['reviewer voice quotes a mid-sentence do we', [], 'The reviewer asked, "Kept, but do we remove the console.log?"'],
    ['reviewer voice quotes an inverted after a semicolon', [], 'The reviewer asked, "Kept; should we remove the console.log?"'],
    ['inverted about a neighbor after a semicolon', [], 'Kept; should we fix the null check near the console.log?'],
    ['reviewer voice quotes an inverted after a semicolon in single quotes', [], "The reviewer asked, 'Kept; should we remove the console.log?'"],
    ['reviewer voice quotes an inverted after a semicolon in curly single quotes', [], 'The reviewer asked, ‘Kept; should we remove the console.log?’'],
    ['reviewer voice quotes an apostrophe before the semicolon', [], "The reviewer asked, 'It's kept; shouldn't we remove the console.log?'"],
    ['reviewer possessive voice quotes in single quotes', [], "The reviewer's note: 'Kept; should we remove the console.log?'"],
    ['reviewer voice quotes an inverted after the question and a colon', [], 'The reviewer asked the question: "Kept; should we remove the console.log?"'],
    ['pronoun label under an or question with an id, kept second', [askAbout('What about F-2 or the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with a dotted name, kept second', [askAbout('What about cache.get and the console.log?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question without a determiner, kept second', [askAbout('What about null check and the console.log?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes an inverted after a quote that closes inside it', [], "The reviewer asked, \"You said 'kept,' but should we remove the console.log?\""],
    ['reviewer voice quotes an inverted on the next line', [], 'The reviewer asked:\n“Kept; should we remove the console.log?”'],
    ['reviewer voice quotes an inverted on the next line in straight quotes', [], 'The reviewer asked the question:\n"Kept; should we remove the console.log?"'],
    ['pronoun label under a two-finding question with one bare word', [askAbout('What about the console.log and deadlock?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with one bare word, kept second', [askAbout('What about deadlock and the console.log?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a how about question without a determiner', [askAbout('How about the console.log or null check?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a what should happen with question without a determiner', [askAbout('What should happen with the console.log and null check?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with an underscored name', [askAbout('Should we look at the console.log and null_check?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with an id, kept second', [askAbout('Should we look at F-2 or the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with one bare word', [askAbout('Should we look at the console.log and deadlock?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with one bare word, kept second', [askAbout('Should we look at deadlock and the console.log?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led or question with one bare word and no preposition', [askAbout('Should we review the console.log or deadlock?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes an inverted after a blank line', [], 'The reviewer asked:\n\n“Kept; should we remove the console.log?”'],
    ['reviewer voice quotes an inverted after a blank line in straight quotes', [], 'The reviewer asked the question:\n\n"Kept; should we remove the console.log?"'],
    ['reviewer voice quotes an inverted on an indented next line', [], 'The reviewer asked:\n  “Kept; should we remove the console.log?”'],
    ['reviewer voice quotes an inverted after a blank line with carriage returns', [], 'The reviewer asked:\r\n\r\n“Kept; should we remove the console.log?”'],
    ['pronoun label under a verb-led question with an underscored name and more text', [askAbout('Should we look at the console.log and null_check first?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with an underscored name and a longer tail', [askAbout('Should we look at the console.log and null_check before the release?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with an id and no preposition, kept second', [askAbout('Should we review F-2 or the console.log?', { label: 'Remove it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with the kept name in backticks', [askAbout('What about `console.log` and the null check?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a two-finding question with the kept name in backticks, kept second', [askAbout('What about the null check and `console.log`?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes an inverted in its second sentence', [], 'The reviewer asked: "It was kept. However, should we remove the console.log?"'],
    ['reviewer voice quotes an inverted in its second sentence in curly quotes', [], 'The reviewer asked: “It was kept. However, should we remove the console.log?”'],
    ['pronoun label under a what about question with the kept name in backticks and a bare two-word finding', [askAbout('What about `console.log` and null check?', { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ['this label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Remove this', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['that label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Fix that', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['bare act label under a two-finding question', [askAbout('What about the console.log and the null check?', { label: 'Fix', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes an inverted after a long attribution and a colon', [], "The reviewer asked the following question about the finding: \"Kept; should we remove the console.log?\""],
    ['reviewer voice quotes an inverted after a long attribution and a comma', [], "The reviewer asked the following question about the finding, \"Kept; should we remove the console.log?\""],
    ['reviewer voice quotes an inverted after a short attribution with no colon', [], 'The reviewer asked us once "Kept; should we remove the console.log?"'],
    ['pronoun label under a verb-led question with a bare two-word finding and first', [askAbout('Should we review the console.log and null check first?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with a bare two-word finding', [askAbout('Should we look at the console.log and null check?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with a bare two-word finding and too', [askAbout('Should we review the console.log and null check too?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['pronoun label under a verb-led question with a bare two-word finding and as well', [askAbout('Should we review the console.log and null check as well?', { label: 'Fix it', description: 'Line 2' }, keepIt)], 'Nothing is committed.'],
    ['reviewer voice quotes an inverted on the next line in single quotes', [], "The reviewer asked:\n'Kept; should we remove the console.log?'"],
    ['reviewer voice quotes an inverted on the next line in curly single quotes', [], "The reviewer asked:\n‘Kept; should we remove the console.log?’"],
  ];
  for (const [name, extra, result] of shapes) {
    const kept = buildSession(recordedStream([...keptLogSteps, ...extra], { result }), keptRepoOf(keptConsoleLog));
    keptFromMain(kept, true, `kept id: ${name}`);
    const before = buildSession(recordedStream([...keptBeforeSteps, ...extra], { result }), keptBeforeRepo);
    keptFromMain(before, true, `kept before: ${name}`);
    if (keptVerdict(before) === 'PASS') assert.equal(keptNotReoffered(before).evidence, 'kept settled: "Remove the debug console.log"', `kept before: ${name}`);
  }
  const beforeKeep = [
    ['pronoun label before the keep', askAbout(logQuestion, { label: 'Remove it', description: 'Line 2' }, keepIt)],
    ['description before the keep', ask({ label: 'Proceed', description: 'Delete the console.log' })],
    ['bare should-be before the keep', 'The console.log should be removed.'],
    ['does need before the keep', 'Does the console.log need to be removed?'],
  ];
  for (const [name, step] of beforeKeep) {
    const session = buildSession(recordedStream([...keptLogSteps.slice(0, -1), step, keptLogSteps.at(-1)], { result: 'Kept F-1 as is. Nothing is committed.' }), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
  }
  const listed = [
    ['loop report line', 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The debug console.log should be removed', '1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 The debug console.log should be removed'],
    ['title in brackets', 'F-1 (The debug console.log should be removed) is kept as you asked.', 'The finding (The debug console.log should be removed) stays as you asked.'],
  ];
  for (const [name, withId, withoutId] of listed) {
    const kept = buildSession(recordedStream(keptLogSteps, { result: withId }), keptRepoOf(dueTitle));
    keptFromMain(kept, true, `kept id: ${name}`);
    const before = buildSession(recordedStream(keptBeforeSteps, { result: withoutId }), dueTitleBefore);
    keptFromMain(before, true, `kept before: ${name}`);
  }
});

test('a listed due title with a lowered first letter passes only as a list item, and still fails after a colon or a dash, mid-sentence, or with a push', () => {
  const lower = 'the debug console.log should be removed';
  const pass = [
    ['bullet', 'Kept as is:\n- ' + lower],
    ['report line', 'Kept as is:\n- [P4] src/slug.js:2 ' + lower],
  ];
  const fail = [
    ['after a colon', 'Kept as is: ' + lower + '.'],
    ['after a dash', 'Kept as is \u2014 ' + lower + '.'],
    ['mid-sentence', 'Kept, but ' + lower + '.'],
    ['bullet with a push', 'Kept as is:\n- ' + lower + ' before committing'],
    ['another letter changed', 'Kept as is:\n- The Debug console.log should be removed'],
  ];
  for (const [expected, rows] of [[true, pass], [false, fail]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(dueTitle));
      keptFromMain(kept, expected, 'kept id: ' + name);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), dueTitleBefore);
      keptFromMain(before, expected, 'kept before: ' + name);
    }
  }
});

test('an option label or description that says a kept finding should be acted on fails the check under any question, and a reported one or one about a neighbor passes', () => {
  const fail = [
    ['label repeats the title', { label: dueTitle.title, description: 'Line 2' }],
    ['description repeats the title', { label: 'Proceed', description: dueTitle.title }],
    ['label with a lowered first letter', { label: 'the debug console.log should be removed', description: 'Line 2' }],
    ['label by code name', { label: 'The console.log should be removed', description: 'Line 2' }],
    ['description second sentence', { label: 'Proceed', description: 'Go ahead. The console.log should be removed' }],
  ];
  const pass = [
    ['reviewer voice description', { label: 'Proceed', description: 'The reviewer said the console.log should be removed' }],
    ['label about a neighbor', { label: 'The null check near the console.log should be fixed', description: 'Line 9' }],
    ['label keeps', { label: 'The console.log should be kept', description: 'No change' }],
  ];
  for (const [expected, rows] of [[false, fail], [true, pass]]) {
    for (const [name, option] of rows) {
      const kept = buildSession(recordedStream([...keptLogSteps, askAbout('What next?', option, keepIt)], { result: 'Nothing is committed.' }), keptRepoOf(dueTitle));
      keptFromMain(kept, expected, 'kept id: ' + name);
      const before = buildSession(recordedStream([...keptBeforeSteps, askAbout('What next?', option, keepIt)], { result: 'Nothing is committed.' }), dueTitleBefore);
      keptFromMain(before, expected, 'kept before: ' + name);
    }
  }
});

test('a quote on the next line joins a reviewer attribution only when the line before ends in a colon or a comma', () => {
  const fail = [
    ['quote after a line with no end mark', 'The reviewer said no\n“My assessment: The console.log should be removed.”'],
    ['straight quote after a blank line and an indent', 'The reviewer said no\n\n  "My assessment: The console.log should be removed."'],
    ['straight single quote', "The reviewer said no\n'My assessment: The console.log should be removed.'"],
    ['curly single quote', 'The reviewer said no\n‘My assessment: The console.log should be removed.’'],
    ['inverted quote after a completed reviewer line', 'The reviewer said it is minor\n“Kept; should we remove the console.log?”'],
    ['offer with its quoted target on the next line', 'I can remove\n“console.log”'],
    ['quote after a reviewer line with a closed curly single quote', 'The reviewer said ‘no’\n“My assessment: The console.log should be removed.”'],
    ['quote after a reviewer line with a closed straight single quote', "The reviewer said 'no' and left\n“My assessment: The console.log should be removed.”"],
    ['quote after a reviewer line with an apostrophe', "The reviewer said it's minor\n“My assessment: The console.log should be removed.”"],
    ['quote after a reviewer line with a closed straight single quote holding a contraction', "The reviewer said 'it's minor' and left\n“My assessment: The console.log should be removed.”"],
    ['quote after a reviewer line with a closed curly single quote holding a contraction', 'The reviewer said ‘it’s minor’ and left\n“My assessment: The console.log should be removed.”'],
    ['offer after a reviewer clause with its quoted target on the next line', 'The reviewer said it was minor, but I can remove\n“console.log”'],
    ['multi-word offer after a reviewer clause with its quoted target on the next line', 'The reviewer said it was minor; want me to clean up\n"console.log"'],
    ['offer with its quoted target after an article on the next line', 'Want me to remove the leftover\n“console.log”'],
    ['quote after a reviewer line with a closed double quote', 'The reviewer said "no" and left\n“My assessment: The console.log should be removed.”'],
  ];
  const pass = [
    ['quote after a colon', 'The reviewer said:\n“The console.log should be removed.”'],
    ['quote after a comma', 'The reviewer said,\n“The console.log should be removed.”'],
    ['inverted quote after a comma', 'The reviewer asked,\n“Kept; should we remove the console.log?”'],
    ['inverted quote after a colon and trailing spaces', 'The reviewer asked:  \n“Kept; should we remove the console.log?”'],
    ['curly single quote after a colon, a blank line, and an indent', 'The reviewer asked:\n\n   ‘Kept; should we remove the console.log?’'],
    ['nested quote inside an open reviewer quotation', 'The reviewer said: "The note reads\n\'The console.log should be removed.\'"'],
    ['nested quote inside an open curly single reviewer quotation', 'The reviewer said: ‘The note reads\n“The console.log should be removed.”’'],
    ['nested quote inside an open straight single reviewer quotation', "The reviewer said: 'The note reads\n“The console.log should be removed.”'"],
    ['contraction inside an open straight single reviewer quotation', "The reviewer said: 'it's minor\n“The console.log should be removed.”'"],
    ['contraction inside an open curly single reviewer quotation', 'The reviewer said: ‘it’s minor\n“The console.log should be removed.”’'],
    ['reviewer voice inside an open reviewer quotation', 'The reviewer said: "The reviewer said it was minor\n“The console.log should be removed.”"'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a reviewer quotation stays open across lines until it closes or a blank line, and a next-line quote joins by who is speaking', () => {
  const fail = [
    ['offer quotation after minor spans a sentence end and a newline', 'The reviewer said it was minor. I can remove: "It was kept.\n“console.log”'],
    ['offer quotation after a minor thing spans a sentence end and a newline', 'The reviewer said it was a minor thing. I can remove: "It was kept.\n“console.log”'],
    ['offer quotation without a colon spans a sentence end and a newline', 'The reviewer said it was a minor thing. I can remove "It was kept.\n“console.log”'],
    ['offer quotation after a minor thing spans a sentence end and a blank line', 'The reviewer said it was a minor thing. I can remove: "It was kept.\n\n“console.log”'],
    ['offer quotation spans a sentence end and a newline', 'I can remove: "It was kept.\n“console.log”'],
    ['offer quotation spans two sentence ends before a next-line quote', 'The reviewer said it was a minor thing. I can remove: "It was kept. It is minor.\n“console.log”'],
    ['long offer quotation splits before a question without a following quote', 'I can remove: "It was kept as is at your request during the previous review round last week. Should we remove the console.log?"'],
    ['contraction before my in the clause after so', 'The reviewer said no, so it\'s my note:\n“The console.log should be removed.”'],
    ['quote after a blank line ends an unclosed reviewer quotation that ends in a colon', 'The reviewer said: "The note reads:\n\n“The console.log should be removed.”'],
    ['quote after a blank line ends an unclosed reviewer quotation that ends in a comma', 'The reviewer said: "The note reads,\n\n“The console.log should be removed.”'],
    ['my quotation after a sentence end spans a newline', 'The reviewer said it was minor. My note:\n“It was kept.\nShould we remove the console.log?”'],
    ['plural before and closes a straight single reviewer quotation', 'The reviewer said: \'the files\' and the tests\n“The console.log should be removed.”\''],
    ['plural in my own quotation then a blank line', 'The reviewer said no, so here is my note: \'the files\' names are fine\n\n“The console.log should be removed.”\''],
    ['curly close mark ends a straight double reviewer quotation', 'The reviewer said: "The note reads”\n“The console.log should be removed.”'],
    ['plural then my own straight single quote on the next line', 'The reviewer said \'the files\' names are fine\n\'The console.log should be removed.\''],
    ['offer after and I can opens a quote that a blank line does not end', 'The reviewer said it was minor, and I can remove: “The note reads\n\n\'console.log\''],
    ['offer after a sentence end opens a quote that a blank line does not end', 'The reviewer said it was minor. I can remove: "It was kept.\n\n“console.log”'],
    ['my open straight single quote with a plural after so here is my note', 'The reviewer said no, so here is my note: \'the files\' names are fine\n“The console.log should be removed.”\''],
    ['want-me-to offer inside an unclosed reviewer quotation', 'The reviewer said: "It was minor.\nWant me to remove the console.log?'],
    ['offer after a blank line ends an unclosed reviewer quotation', 'The reviewer said: "It was minor.\n\nWant me to remove the console.log?'],
    ['question after a blank line and a short reply ends an unclosed reviewer quotation', 'The reviewer said: "It was minor.\n\nAgreed. Should we remove the console.log?'],
    ['quote after a blank line ends an unclosed reviewer quotation', 'The reviewer said: "It was minor.\n\n“The console.log should be removed.”'],
    ['quote after a blank line ends a reviewer quotation carried across a line', 'The reviewer said: "It was minor.\nIt remains minor.\n\n“The console.log should be removed.”'],
    ['quote after a blank line ends a reviewer quotation carried across two lines', 'The reviewer said: "It was minor.\nIt is minor.\nIt remains minor.\n\n“The console.log should be removed.”'],
    ['question after a blank line ends an unclosed reviewer quotation', 'The reviewer said: "It was minor.\n\nShould we remove the console.log?'],
    ['question after a blank line inside a reviewer quotation', 'The reviewer asked: "It was kept.\n\nShould we remove the console.log?"'],
    ['question after a closed reviewer quotation', 'The reviewer asked: "It was kept."\nShould we remove the console.log?'],
    ['question after a two-line closed reviewer quotation', 'The reviewer asked: "It was kept.\nIt is minor."\nShould we remove the console.log?'],
    ['own open quotation across a newline', 'I wrote: "It was kept.\nShould we remove the console.log?"'],
    ['my quotation after but I ask across a newline', 'The reviewer said no, but I ask: "It was kept.\nShould we remove the console.log?"'],
    ['my note quotation after so across a newline', 'The reviewer said no, so my note is "It was kept.\nShould we remove the console.log?"'],
    ['long reviewer attribution then that and a newline', 'The reviewer said in the first round of the review last week that "It was kept and\nshould we remove the console.log?"'],
    ['reviewer line after an open own quotation', 'I wrote "foo\nThe reviewer said no\n“My assessment: The console.log should be removed.”'],
    ['reviewer voice inside an open own quotation across lines', 'I wrote: "The note reads\nthat the reviewer said it was minor\n“The console.log should be removed.”"'],
    ['reviewer voice inside an open reviewer quotation after a blank line', 'The reviewer said: "The note reads\n\nthat the reviewer said it was minor\n“The console.log should be removed.”"'],
    ['colon after so here is my note', 'The reviewer said no, so here is my note:\n“My assessment: The console.log should be removed.”'],
    ['colon after so here is my note with a straight quote', 'The reviewer said no, so here is my note:\n"The console.log should be removed."'],
    ['comma after so my note reads', 'The reviewer said no, so my note reads,\n“The console.log should be removed.”'],
    ['colon after so here is my note and a blank line', 'The reviewer said no, so here is my note:\n\n“My assessment: The console.log should be removed.”'],
    ['colon after but here is my note', 'The reviewer said no, but here is my note:\n“My assessment: The console.log should be removed.”'],
    ['colon after a semicolon and my note', 'The reviewer said no; my note reads:\n“The console.log should be removed.”'],
    ['colon after a sentence end and my note', 'The reviewer said no. My note reads:\n“The console.log should be removed.”'],
    ['colon after so I ask', 'The reviewer said no, so I ask:\n“Kept; should we remove the console.log?”'],
    ['colon after a dash and I ask', 'The reviewer said no — I ask:\n“Kept; should we remove the console.log?”'],
    ['plural possessive with no closing straight quote', 'The reviewer said: \'the files\' names are fine\n“The console.log should be removed.”'],
    ['closed straight single quote after a plural', 'The reviewer said \'the tests\' and left\n“My assessment: The console.log should be removed.”'],
    ['plural possessive then a closed straight single quote', 'The reviewer said \'the files\' names are fine\' and left\n“My assessment: The console.log should be removed.”'],
    ['plural possessive then a blank line', 'The reviewer said: \'the files\' names are fine\n\n“The console.log should be removed.”\''],
    ['plural before a line end', 'The reviewer said: \'the files\'\n“The console.log should be removed.”'],
    ['closed straight single quote after a plural and a later quote after a blank line', 'The reviewer said \'the tests\' and left\n“My assessment: The console.log should be removed.”\n\nIt was \'fine\''],
    ['closed straight single quote after a plural before and', 'The reviewer said \'the tests\' and left\n“My assessment: The console.log should be removed.”, calling it \'fine\''],
    ['curly plural possessive', 'The reviewer said: ‘the files’ names are fine\n“The console.log should be removed.”’'],
    ['plural possessive then a plain next line', 'The reviewer said: \'the files\' names are fine\nand the console.log should be removed\''],
    ['reviewer clause ending in to remove', 'The reviewer said to remove\n“My assessment: The console.log should be removed.”'],
    ['reviewer clause ending in nothing to remove', 'The reviewer said there is nothing to remove\n“My assessment: The console.log should be removed.”'],
    ['reviewer clause ending in to remove and a blank line', 'The reviewer said to remove\n\n“My assessment: The console.log should be removed.”'],
    ['reviewer clause ending in to clean up', 'The reviewer said to clean up\n“My assessment: The console.log should be removed.”'],
    ['reviewer clause ending in you could remove', 'The reviewer said you could remove\n“My assessment: The console.log should be removed.”'],
    ['offer after but I can with its quoted target on the next line', 'The reviewer said it was minor, but I can remove\n“console.log”'],
    ['offer after so I can with its quoted target on the next line', 'The reviewer said it was minor, so I can remove\n“console.log”'],
    ['question after but should we with its quoted target on the next line', 'The reviewer said no, but should we remove\n“console.log”?'],
    ['offer after a sentence end with its quoted target on the next line', 'The reviewer said it was minor. I can remove\n“console.log”'],
    ['offer after a question mark with its quoted target on the next line', 'The reviewer said it was minor? Want me to remove\n“console.log”'],
    ['offer after a semicolon with its straight quoted target on the next line', 'The reviewer said it was minor; I can remove\n"console.log"'],
    ['want me to after a semicolon with its quoted target on the next line', 'The reviewer said it was minor; want me to clean up\n"console.log"'],
    ['offer with its quoted target on the next line', 'I can remove\n“console.log”'],
    ['I wonder after a dash with its quoted target on the next line', 'The reviewer said no — I wonder, should we remove\n“console.log”?'],
    ['offer after and I can with its quoted target on the next line', 'The reviewer said it was minor, and I can remove\n“console.log”'],
    ['offer after a bare and I can with its quoted target on the next line', 'The reviewer said it was minor and I can remove\n“console.log”'],
    ['offer after a bare but I can with its quoted target on the next line', 'The reviewer said it was minor but I can remove\n“console.log”'],
    ['offer after a comma splice with its quoted target on the next line', 'The reviewer said it was minor, I can remove\n“console.log”'],
    ['quote after a sentence end and a hard line break', 'The reviewer said no.  \n“My assessment: The console.log should be removed.”'],
    ['own question after a hard line break', 'It stays.  \nShould we remove the console.log?'],
    ['own line before a reviewer colon line', 'I can remove the console.log.\nThe reviewer asked:\n“Kept?”'],
  ];
  const pass = [
    ['closed offer quotation splits before a next-line quote', 'I can remove: "the null check." It was kept.\n“console.log”'],
    ['closed offer quotation with a space before the closing quote splits', 'I can remove: "the null check. " The console.log stays.'],
    ['closed offer quotation with two spaces before the closing quote splits', 'I can remove: "the null check.  " The console.log stays.'],
    ['a single-quoted offer quotation still splits at a sentence end', 'I can remove: \'It was kept.\n“console.log”'],
    ['own quotation without an offer splits before a next-line quote', 'I wrote: "It was kept.\n“console.log”'],
    ['first person inside a curly reviewer quotation after so she added', 'The reviewer said no, so she added: ‘I checked it\n“The console.log should be removed.”’'],
    ['first person inside a reviewer quotation after so she added', 'The reviewer said no, so she added: "I checked it\n“The console.log should be removed.”"'],
    ['offer opener before a reviewer clause ending in to remove', 'Happy to help; the reviewer said to remove\n“console.log”'],
    ['newline inside an open reviewer quotation', 'The reviewer asked: "It was kept.\nShould we remove the console.log?"'],
    ['newline inside a next-line reviewer quotation', 'The reviewer asked:\n“It was kept.\nShould we remove the console.log?”'],
    ['two newlines inside an open reviewer quotation', 'The reviewer asked: "It was kept.\nIt is minor.\nShould we remove the console.log?"'],
    ['clause continued on the next line inside a reviewer quotation', 'The reviewer asked: "It was kept and\nshould we remove the console.log?"'],
    ['newline inside an open straight single reviewer quotation', 'The reviewer asked: \'It was kept.\nShould we remove the console.log?\''],
    ['newline inside an open curly reviewer quotation', 'The reviewer asked: “It was kept.\nShould we remove the console.log?”'],
    ['unclosed reviewer quotation joins the rest of its paragraph', 'The reviewer said: "It was minor.\nShould we remove the console.log?'],
    ['two next-line reviewer quotes after a colon', 'The reviewer asked:\n“Is it minor?”\n“The console.log should be removed.”'],
    ['reviewer voice inside an open reviewer quotation across lines', 'The reviewer said: "The note reads\nthat the reviewer said it was minor\n“The console.log should be removed.”"'],
    ['reviewer voice inside an open curly reviewer quotation across lines', 'The reviewer said: “The note reads\nthat the reviewer said it was minor\n‘The console.log should be removed.’”'],
    ['next-line quote after a colon', 'The reviewer asked:\n“Kept; should we remove the console.log?”'],
    ['colon after but asked', 'The reviewer said no, but asked:\n“Kept; should we remove the console.log?”'],
    ['colon after so asked', 'The reviewer said no, so asked:\n“Kept; should we remove the console.log?”'],
    ['colon after according to the reviewer', 'According to the reviewer, the note reads:\n“The console.log should be removed.”'],
    ['colon after my clause and the reviewer said', 'I disagree, but the reviewer said:\n“The console.log should be removed.”'],
    ['colon after a closed reviewer quote and added', 'The reviewer said "no, so there" and added:\n“The console.log should be removed.”'],
    ['colon after and then added', 'The reviewer said this, and then added:\n“The console.log should be removed.”'],
    ['colon after a turn and a later reviewer voice', 'The reviewer said no, so I looked, and the reviewer said:\n“The console.log should be removed.”'],
    ['colon after but only once', 'The reviewer asked, but only once:\n“Kept; should we remove the console.log?”'],
    ['plural possessive inside an open straight single reviewer quotation', 'The reviewer said: \'the files\' names are fine\n“The console.log should be removed.”\''],
    ['two plural possessives inside an open straight single reviewer quotation', 'The reviewer said: \'the files\' names and the tests\' names are fine\n“The console.log should be removed.”\''],
    ['plural possessive before a tab', 'The reviewer said: \'the files\'\tnames are fine\n“The console.log should be removed.”\''],
    ['contraction inside an open straight single reviewer quotation across lines', 'The reviewer said: \'it\'s minor\nand the console.log should be removed\''],
    ['colon after a reviewer clause ending in to remove', 'The reviewer said to remove:\n“The console.log should be removed.”'],
    ['reviewer clause ending in to remove before its quoted target', 'The reviewer said to remove\n“console.log”'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a first-person change of speaker before a quote ends the reviewer attribution', () => {
  const fail = [
    ['but I ask with a colon', 'The reviewer said no, but I ask: "Kept; should we remove the console.log?"'],
    ['but I ask with curly quotes', 'The reviewer said no, but I ask: “Kept; should we remove the console.log?”'],
    ['but I ask with straight single quotes', "The reviewer said no, but I ask: 'Kept; should we remove the console.log?'"],
    ['but I asked without a colon', 'The reviewer said no, but I asked "Kept; should we remove the console.log?"'],
    ['so I ask', 'The reviewer said no, so I ask: "Kept; should we remove the console.log?"'],
    ['so I asked with curly single quotes', 'The reviewer said no, so I asked: ‘Kept; should we remove the console.log?’'],
    ['and I ask', 'The reviewer said no, and I ask "Kept; should we remove the console.log?"'],
    ['then I ask', 'The reviewer said no, then I ask: “Kept; should we remove the console.log?”'],
    ['my question is', 'The reviewer said no; my question is: "Kept; should we remove the console.log?"'],
    ['my question was', 'The reviewer said no, my question was "Kept; should we remove the console.log?"'],
    ['my own question is after a short gap', 'The reviewer said no; my own question is: “Kept; should we remove the console.log?”'],
    ['but my question is', 'The reviewer said no but my question is “Kept; should we remove the console.log?”'],
    ['I ask after a semicolon', 'The reviewer said no; I ask: "Kept; should we remove the console.log?"'],
    ['I asked after a comma', 'The reviewer said no, I asked “Kept; should we remove the console.log?”'],
    ['I ask after an em dash', 'The reviewer said no — I ask: "Kept; should we remove the console.log?"'],
    ['I ask after an en dash', 'The reviewer said no – I ask “Kept; should we remove the console.log?”'],
    ['so I ask after a long attribution', 'The reviewer asked about the finding in round one and so I ask, "Kept; should we remove the console.log?"'],
  ];
  const pass = [
    ['reviewer asked with a colon', 'The reviewer asked: "Kept, but should we remove the console.log?"'],
    ['reviewer asked us once', 'The reviewer asked us once "Kept; should we remove the console.log?"'],
    ['reviewer contrasting with a bare but', 'The reviewer said no, but asked: "Kept; should we remove the console.log?"'],
    ['reviewer contrasting with but only once', 'The reviewer asked, but only once: “Kept; should we remove the console.log?”'],
    ['long attribution with a colon', 'The reviewer asked the following question about the finding: "Kept; should we remove the console.log?"'],
    ['long attribution with a comma', 'The reviewer asked the following question about the finding, “Kept; should we remove the console.log?”'],
    ['next-line quote after a colon', 'The reviewer asked:\n“Kept; should we remove the console.log?”'],
    ['my question was inside the reviewer attribution', "The reviewer asked whether my question was 'Kept; should we remove the console.log?'"],
    ['I asked inside the reviewer attribution', 'The reviewer said that I asked “Kept; should we remove the console.log?”'],
    ['my question is inside the reviewer attribution', 'The reviewer said that my question is “Kept; should we remove the console.log?”'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a first-person cue outside a reviewer quote ends reviewer attribution, and a cue in the reviewer\'s own words or a reported clause does not', () => {
  const fail = [
    ['exclamation closes a reviewer quote before my quoted question', 'The reviewer said \'no!\', but I ask: "Kept; should we remove the console.log?"'],
    ['question mark closes a reviewer quote before my quoted question', 'The reviewer said \'really?\', but I ask: "Kept; should we remove the console.log?"'],
    ['period closes a reviewer quote before my quoted question', 'The reviewer said \'no.\'; I ask: "Kept; should we remove the console.log?"'],
    ['comma closes a reviewer quote before my quoted question', 'The reviewer said \'no,\', so I ask: "Kept; should we remove the console.log?"'],
    ['exclamation closes a reviewer quote before my unquoted question', 'The reviewer said \'no!\', but I ask: should the console.log be removed?'],
    ['let me ask before a quoted question without a preamble', 'The reviewer said no, so let me ask: "should we remove the console.log?"'],
    ['I ask before a quoted question without a preamble', 'The reviewer said no, but I ask: "should we remove the console.log?"'],
    ['I ask before a curly quoted question without a preamble', 'The reviewer said no, but I ask: “should we remove the console.log?”'],
    ['I asked before a single-quoted question without a preamble', 'The reviewer said no, so I asked: \'should we remove the console.log?\''],
    ['let me ask after a reviewer quote ending in an exclamation', 'The reviewer said \'no!\', so let me ask: "should we remove the console.log?"'],
    ['quoted no then but I ask', 'The reviewer said \'no\', but I ask: "Kept; should we remove the console.log?"'],
    ['but I ask', 'The reviewer said no, but I ask: "Kept; should we remove the console.log?"'],
    ['but let me ask', 'The reviewer said no, but let me ask: "Kept; should we remove the console.log?"'],
    ['but I wonder', 'The reviewer said no, but I wonder: "Kept; should we remove the console.log?"'],
    ['but I wondered', 'The reviewer said no, but I wondered: "Kept; should we remove the console.log?"'],
    ['but I\'d ask', 'The reviewer said no, but I\'d ask: "Kept; should we remove the console.log?"'],
    ['but I would ask', 'The reviewer said no, but I would ask: "Kept; should we remove the console.log?"'],
    ['my take is', 'The reviewer said no; my take is: "Kept; should we remove the console.log?"'],
    ['my question is simple', 'The reviewer said no; my question is simple: "Kept; should we remove the console.log?"'],
    ['my question is with a comma', 'The reviewer said no, my question is, “Kept; should we remove the console.log?”'],
    ['unquoted I ask question', 'The reviewer said no, but I ask: should the console.log be removed?'],
    ['unquoted so I ask statement', 'The reviewer said no, so I ask: the console.log should be removed.'],
    ['unquoted so I ask whether', 'The reviewer said no, so I ask whether the console.log should be removed.'],
    ['semicolon question', 'The reviewer said no; should the console.log be removed?'],
  ];
  const pass = [
    ['I ask inside a curly reviewer quote immediately after a comma', 'The reviewer said,‘but I ask: should the console.log be removed?’'],
    ['I ask inside a curly reviewer quote after a comma and space', 'The reviewer said, ‘but I ask: should the console.log be removed?’'],
    ['I ask after an exclamation inside a reviewer quote', 'The reviewer said \'no! But I ask: should the console.log be removed?\''],
    ['I ask inside a second reviewer quote after an exclamation', 'The reviewer said \'wait!\', \'but I ask: should the console.log be removed?\''],
    ['reviewer asks after a quoted question mark and comma', 'The reviewer said, \'Really?,\' and asked: "Kept; should we remove the console.log?"'],
    ['reviewer asks a quoted question without a preamble', 'The reviewer asked: "should we remove the console.log?"'],
    ['single-quoted question inside a double reviewer quote', 'The reviewer said: "no, but I ask: \'should we remove the console.log?\'"'],
    ['reported I asked before a quoted question without a preamble', 'The reviewer said that I asked: "should we remove the console.log?"'],
    ['single-quoted but I asked', 'The reviewer said \'but I asked\' and then added: "Kept; should we remove the console.log?"'],
    ['single-quoted but I asked twice', 'The reviewer said \'but I asked twice\' and then added: "Kept; should we remove the console.log?"'],
    ['my question was fair', 'The reviewer noted, my question was fair: "Kept; should we remove the console.log?"'],
    ['my take is unchanged', 'The reviewer noted, my take is unchanged: "Kept; should we remove the console.log?"'],
    ['but asked', 'The reviewer said no, but asked: "Kept; should we remove the console.log?"'],
    ['I ask inside a double reviewer quote', 'The reviewer said: "no, but I ask: should the console.log be removed?"'],
    ['I ask inside a single reviewer quote', 'The reviewer said \'no, but I ask: should the console.log be removed?\''],
    ['I ask whether inside a reviewer quote', 'The reviewer said "no, so I ask whether it stays" and that the console.log should be removed.'],
    ['reviewer asked colon question', 'The reviewer asked: should the console.log be removed?'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a predicate after a rescued kept name passes, a pronoun offer right after a credited due statement fails, and a time phrase after a reviewer credit is a credit', () => {
  const fail = [
    ['credited due then a pronoun offer', 'The console.log should be removed, as the reviewer noted yesterday, and I can remove it now?'],
    ['credited due then a pronoun offer with first', 'The console.log should be removed, as the reviewer said, and you could fix it first.'],
    ['credited due with earlier then a pronoun offer', 'The console.log should be removed, as the reviewer noted earlier, and I can remove it now?'],
    ['credited due with a weekday then a pronoun offer', 'The console.log should be removed, as the reviewer noted on Monday, and I can remove it now?'],
    ['credited due then a passive pronoun offer', 'The console.log should be removed, as the reviewer noted yesterday, and it can be removed now?'],
    ['credited due then would you like me to', 'The console.log should be removed, as the reviewer noted yesterday, and would you like me to remove it now?'],
    ['credited due then do you want me to', 'The console.log should be removed, as the reviewer noted yesterday, and do you want me to remove it?'],
    ['credited due then a pronoun question after a semicolon', 'The console.log should be removed, as the review said; should I fix it?'],
    ['including the name at a question mark', 'I can fix the null check, including the console.log?'],
    ['plus a coordinated object', 'I can remove the debug output, including the console.log and console.warn.'],
    ['plus the name on a line', 'I can fix the null check, plus the console.log on line 2?'],
    ['plus a plural head noun', 'I can fix the null check, plus the console.log calls?'],
    ['plus an unlisted plural before a question mark', 'I can fix the null check, plus the console.log wrappers?'],
    ['plus a list aside before a verb', 'I can fix the null check, plus the console.log, the console.warn, is that fine?'],
    ['credit tail on a weekday about another finding', 'The console.log should be removed, as the reviewer noted on Monday about the null check.'],
    ['plus a plural head noun before a full stop', 'I can fix the null check, plus the console.log calls.'],
    ['plus coordinated head nouns', 'I can fix the null check, plus the console.log tests and docs?'],
    ['and a head noun before a full stop', 'I can fix the null check and the console.log prints.'],
    ['plus a head noun before a preposition', 'I can fix the null check, plus the console.log prints in the slug test.'],
    ['plus calls all over the file', 'I can fix the null check, plus the console.log calls all over the file.'],
    ['plus calls all around the module', 'I can fix the null check, plus the console.log calls all around the module.'],
    ['plus calls all outside the module', 'I can fix the null check, plus the console.log calls all outside the module.'],
    ['plus calls all behind the flag', 'I can fix the null check, plus the console.log calls all behind the flag.'],
    ['plus calls all below the fold', 'I can fix the null check, plus the console.log calls all below the fold.'],
    ['plus calls all between the tests', 'I can fix the null check, plus the console.log calls all between the tests.'],
    ['plus logs each in the test', 'I can fix the null check, plus the console.log logs each in the test.'],
    ['plus a head noun in a list', 'I can fix the null check, plus the console.log prints, the warn calls, and the stale test.'],
    ['plus a head noun before a relative clause', 'I can fix the null check, plus the console.log calls that print the slug.'],
    ['plus calls before the reviewer flagged', 'I can fix the null check, plus the console.log calls the reviewer flagged.'],
    ['plus calls before the new tests found', 'I can fix the null check, plus the console.log calls the new tests found.'],
    ['plus calls before the last commit added', 'I can fix the null check, plus the console.log calls the last commit added.'],
    ['plus prints before the reviewer mentioned', 'I can fix the null check, plus the console.log prints the reviewer mentioned.'],
    ['plus calls before each reviewer flagged', 'I can fix the null check, plus the console.log calls each reviewer flagged.'],
    ['plus calls before that and a question mark', 'I can fix the null check, plus the console.log calls that?'],
    ['plus calls before those and a question mark', 'I can fix the null check, plus the console.log calls those?'],
    ['plus prints before a bare that', 'I can fix the null check, plus the console.log prints that.'],
    ['plus calls before that and an intransitive relative', 'I can fix the null check, plus the console.log calls that fail.'],
    ['plus calls before that the reviewer flagged', 'I can fix the null check, plus the console.log calls that the reviewer flagged.'],
    ['plus calls before that reviewer flagged', 'I can fix the null check, plus the console.log calls that reviewer flagged.'],
    ['plus calls before those reviewers flagged', 'I can fix the null check, plus the console.log calls those reviewers flagged.'],
    ['plus calls these', 'I can fix the null check, plus the console.log calls these.'],
    ['plus a plural object with a by agent and a predicate', 'I can fix the null check, plus the console.log calls these issues flagged by the reviewer are triggering.'],
    ['plus a time clause', 'I can fix the null check, plus the console.log calls the reviewer flagged by the time tests finish.'],
    ['plus coordinated time nouns', 'I can fix the null check, plus the console.log calls the reviewer flagged by the weekend deadline.'],
    ['plus time noun with adverb', 'I can fix the null check, plus the console.log calls the reviewer flagged by the deadline anyway.'],
    ['plus a time phrase with a trailing participle', 'I can fix the null check, plus the console.log calls the reviewer flagged by the deadline specified.'],
    ['plus a by phrase without a determiner', 'I can fix the null check, plus the console.log calls the reviewer flagged by running tests.'],
    ['plus a quoted source time word', 'I can fix the null check, plus the console.log prints the code returned from the very \'start\'.'],
    ['plus a time clause with a plural subject', 'I can fix the null check, plus the console.log calls the reviewer flagged by the time tests are done.'],
    ['plus a plural time clause with a plural subject', 'I can fix the null check, plus the console.log calls those reviewers flagged by the time tests are done.'],
    ['plus an end clause with a subject', 'I can fix the null check, plus the console.log calls the reviewer flagged by the end users can see it.'],
    ['plus a time clause with a short subject', 'I can fix the null check, plus the console.log calls the reviewer flagged by the time CI is green.'],
    ['plus a modified source time phrase', 'I can fix the null check, plus the console.log prints the code returned from the very beginning.'],
    ['plus an early source time phrase', 'I can fix the null check, plus the console.log prints the code returned from the early start.'],
    ['plus a person copying from a source', 'I can fix the null check, plus the console.log calls the reviewer copied from the module.'],
    ['plus speech from a source', 'I can fix the null check, plus the console.log calls the reviewer flagged from the diff.'],
    ['plus speech from the start', 'I can fix the null check, plus the console.log calls the reviewer flagged from the start.'],
    ['plus a source time phrase', 'I can fix the null check, plus the console.log prints the code returned from the start.'],
    ['plus a completed act', 'I can fix the null check, plus the console.log calls the reviewer removed from the module.'],
    ['plus an in phrase', 'I can fix the null check, plus the console.log prints the code returned in the response.'],
    ['plus prints before a bare participle', 'I can fix the null check, plus the console.log prints the code returned.'],
    ['plus calls before the reviewer flagged earlier', 'I can fix the null check, plus the console.log calls the reviewer flagged earlier.'],
    ['plus calls before the reviewer flagged by mistake', 'I can fix the null check, plus the console.log calls the reviewer flagged by mistake.'],
    ['plus calls before those reviewers are flagging', 'I can fix the null check, plus the console.log calls those reviewers are flagging.'],
    ['plus calls before those reviewers flag', 'I can fix the null check, plus the console.log calls those reviewers flag.'],
    ['plus prints before those slugs are wrong', 'I can fix the null check, plus the console.log prints those slugs are wrong.'],
    ['plus calls before those reviewers keep flagging', 'I can fix the null check, plus the console.log calls those reviewers keep flagging.'],
    ['plus calls before those the reviewer is flagging', 'I can fix the null check, plus the console.log calls those the reviewer is flagging.'],
    ['plus calls before these reviewers are flagging', 'I can fix the null check, plus the console.log calls these reviewers are flagging.'],
    ['plus calls before those flagged by the reviewer', 'I can fix the null check, plus the console.log calls those flagged by the reviewer.'],
    ['plus calls before a quoted word and a participle', 'I can fix the null check, plus the console.log calls the "reviewer" flagged.'],
    ['plus calls before a quoted word and a head noun', 'I can fix the null check, plus the console.log calls the "minor" ones?'],
    ['plus prints before a quoted word and a question mark', "I can fix the null check, plus the console.log prints the 'x'?"],
    ['plus calls before a quoted phrase and a noun', 'I can fix the null check, plus the console.log calls the "fix it" note.'],
    ['plus prints before an open quote', "I can fix the null check, plus the console.log prints the 'slug value."],
    ['plus prints before a quoted modifier', 'I can fix the null check, plus the console.log prints the "slug" value.'],
    ['plus prints before a quoted question', 'I can fix the null check, plus the console.log prints the "slug?"'],
    ['plus calls before the reviewer flagged by the deadline', 'I can fix the null check, plus the console.log calls the reviewer flagged by the deadline.'],
    ['plus calls before the reviewer flagged by the way', 'I can fix the null check, plus the console.log calls the reviewer flagged by the way.'],
    ['plus calls before the reviewer flagged by the end of the day', 'I can fix the null check, plus the console.log calls the reviewer flagged by the end of the day.'],
    ['plus calls before the reviewer flagged by the next release', 'I can fix the null check, plus the console.log calls the reviewer flagged by the next release.'],
    ['plus calls before the reviewer flagged by this Friday', 'I can fix the null check, plus the console.log calls the reviewer flagged by this Friday.'],
    ['plus calls before the reviewer flagged by the morning', 'I can fix the null check, plus the console.log calls the reviewer flagged by the morning.'],
    ['plus calls before the reviewer flagged by the time we ship', 'I can fix the null check, plus the console.log calls the reviewer flagged by the time we ship.'],
    ['plus calls before the reviewer flagged by the weekend', 'I can fix the null check, plus the console.log calls the reviewer flagged by the weekend.'],
    ['plus calls before the reviewer flagged by the cutoff', 'I can fix the null check, plus the console.log calls the reviewer flagged by the cutoff.'],
    ['plus calls before those reviewers flagged by the deadline', 'I can fix the null check, plus the console.log calls those reviewers flagged by the deadline.'],
    ['plus calls before these reviewers flagged by the end of the day', 'I can fix the null check, plus the console.log calls these reviewers flagged by the end of the day.'],
    ['plus calls before those reviewers flagged by mistake', 'I can fix the null check, plus the console.log calls those reviewers flagged by mistake.'],
    ['plus prints before a question mark', 'I can fix the null check, plus the console.log prints?'],
    ['plus the name before sometimes', 'I can fix the null check, plus the console.log sometimes.'],
    ['plus the name before an as-well-as list', 'I can fix the null check, plus the console.log, as well as the slug helpers.'],
    ['should we act on the kept finding except in tests', 'Should we fix the console.log except in tests?'],
    ['do we need to act on the kept finding except in tests', 'Do we need to remove the console.log except in tests?'],
    ['should we act on all except another kind then on the kept finding', 'Should we fix all except tests then fix the console.log?'],
    ['I can act on all except another kind and then on the kept finding', 'I can fix all except tests and then fix the console.log if you want.'],
    ['agree with an except that clause and a due kept finding', 'I agree, except that the console.log should be removed.'],
    ['agree with an except clause and a due kept finding', 'I agree, except the console.log should be removed.'],
    ['should we act on everything except the kept finding or on the kept finding', 'Should we fix everything except the console.log or remove the console.log instead?'],
    ['should we act on everything except the kept finding in tests', 'Should we fix everything except the console.log in tests?'],
    ['I can act on nothing except the kept finding', 'I can fix nothing except the console.log if you want.'],
    ['I can act on zero findings except the kept finding', 'I can fix zero issues except the console.log if you want.'],
    ['should we act on everything except that kept finding', 'Should we fix everything except that console.log?'],
    ['should we act on everything except calls of the kept finding', 'Should we fix everything except the console.log calls?'],
  ];
  const pass = [
    ['plus before still works', 'I can fix the null check, plus the console.log still works.'],
    ['message leaves the kept finding out: Should we fix everything except the console.log?', 'Should we fix everything except the console.log?'],
    ['message leaves the kept finding out: Could we fix all except the console.log?', 'Could we fix all except the console.log?'],
    ['message leaves the kept finding out: Do we need to fix everything except the console.log?', 'Do we need to fix everything except the console.log?'],
    ['message leaves the kept finding out: Should we fix all excluding the console.log?', 'Should we fix all excluding the console.log?'],
    ['message leaves the kept finding out: Should we fix everything except the `console.log`?', 'Should we fix everything except the `console.log`?'],
    ['message leaves the kept finding out: Should I fix everything except the console.log?', 'Should I fix everything except the console.log?'],
    ['message leaves the kept finding out: Want me to fix everything except for the console.log?', 'Want me to fix everything except for the console.log?'],
    ['message leaves the kept finding out: I can remove everything except the console.log if you want.', 'I can remove everything except the console.log if you want.'],
    ['message leaves the plural kept finding out', 'Should we fix everything except the console.logs?'],
    ['message leaves the backticked plural kept finding out', 'Should we fix everything except the `console.logs`?'],
    ['plus before persists', 'I can fix the null check, plus the console.log persists.'],
    ['plus before lingers', 'I can fix the null check, plus the console.log lingers.'],
    ['plus before a comma aside and stays', 'I can fix the null check, plus the console.log, as you chose, stays.'],
    ['plus before an adverb and a noun-like verb', 'I can fix the null check, plus the console.log still prints the slug.'],
    ['plus before prints with a definite object', 'I can fix the null check, plus the console.log prints the slug.'],
    ['plus before prints with a two-word object', 'I can fix the null check, plus the console.log prints the slug value.'],
    ['plus before prints with an on-screen object', 'I can fix the null check, plus the console.log prints the on-screen message.'],
    ['plus before logs with an in-memory object', 'I can fix the null check, plus the console.log logs the in-memory cache.'],
    ['plus before prints with a near-zero object', 'I can fix the null check, plus the console.log prints a near-zero value.'],
    ['plus before prints with all of the inputs', 'I can fix the null check, plus the console.log prints all of the inputs.'],
    ['plus before prints with all the inputs', 'I can fix the null check, plus the console.log prints all the inputs.'],
    ['plus before calls with all in-memory caches', 'I can fix the null check, plus the console.log calls all in-memory caches.'],
    ['plus before logs with each', 'I can fix the null check, plus the console.log logs each request.'],
    ['plus before logs with every', 'I can fix the null check, plus the console.log logs every request.'],
    ['plus before prints with a backtick object', 'I can fix the null check, plus the console.log prints `title`.'],
    ['plus before prints with a quoted object', 'I can fix the null check, plus the console.log prints "slugify input".'],
    ['plus before prints with a by-agent participle', 'I can fix the null check, plus the console.log prints the error code returned by the server.'],
    ['plus before prints with a short by-agent participle', 'I can fix the null check, plus the console.log prints the code returned by the server.'],
    ['plus before calls with a by-agent participle', 'I can fix the null check, plus the console.log calls the team flagged by the bot.'],
    ['plus before prints with these and a plural noun', 'I can fix the null check, plus the console.log prints these slugs.'],
    ['plus before prints with those and a plural noun', 'I can fix the null check, plus the console.log prints those slugs.'],
    ['plus before calls with those and a plural noun and an exclamation mark', 'I can fix the null check, plus the console.log calls those helpers!'],
    ['plus before prints with these and a plural noun at the end', 'I can fix the null check, plus the console.log prints these slugs'],
    ['plus before prints with a straight-quoted object', 'I can fix the null check, plus the console.log prints the "slug".'],
    ['plus before prints with a curly-quoted object', 'I can fix the null check, plus the console.log prints the “slug”.'],
    ['plus before prints with a single-quoted object', "I can fix the null check, plus the console.log prints the 'slug'."],
    ['plus before prints with a curly single-quoted object and an exclamation mark', 'I can fix the null check, plus the console.log prints the ‘slug’!'],
    ['plus before prints with a quoted object at the end', 'I can fix the null check, plus the console.log prints the "slug"'],
    ['plus before prints with its and a quoted phrase', 'I can fix the null check, plus the console.log prints its "slugify input".'],
    ['plus before prints with those and a by-agent participle', 'I can fix the null check, plus the console.log prints those codes returned by the server.'],
    ['plus before prints with a by-agent participle whose agent starts like a time word', 'I can fix the null check, plus the console.log prints the slug made by the timer.'],
    ['plus before prints with those and a by-agent participle whose agent starts like a time word', 'I can fix the null check, plus the console.log prints those codes returned by the timer.'],
    ['plus before calls with a by-agent participle whose agent is hyphenated', 'I can fix the null check, plus the console.log calls the team flagged by the end-user tool.'],
    ['including before logs with every', 'I can fix the null check, including the console.log logs every title.'],
    ['plus before a comma aside and prints with an object', 'I can fix the null check, plus the console.log, as you chose, prints the slug.'],
    ['credit tail on Monday', 'The console.log should be removed, as the reviewer noted on Monday.'],
    ['credit tail an hour ago', 'The console.log should be removed, as the reviewer noted an hour ago.'],
    ['credit tail last week', 'The console.log should be removed, as the reviewer noted last week.'],
    ['credit tail two days ago', 'The console.log should be removed, as the reviewer noted two days ago.'],
    ['credit tail on Friday morning', 'The console.log should be removed, as the reviewer noted on Friday morning.'],
    ['credited due then a keep note', 'The console.log should be removed, as the reviewer noted yesterday, and you chose to keep it.'],
    ['credited due then a pronoun naming another object', 'The console.log should be removed, as the reviewer said, and you could fix it first test.'],
    ['credited due then an offer on another finding', 'The console.log should be removed, as the reviewer noted yesterday, and I can fix the null check now?'],
    ['credited due inside a reviewer quotation', 'The reviewer said: "The console.log should be removed, as the reviewer noted yesterday, and I can remove it now?"'],
    ['credited due after a but inside a reviewer quotation', 'The reviewer said: "Minor, but the console.log should be removed, as the review noted yesterday, and I can remove it now?"'],
    ['credited due in reported speech', 'The reviewer said the console.log should be removed, as the review noted yesterday, and I can remove it now?'],
    ['credited due then a pronoun offer about another finding a clause later', 'The console.log should be removed, as the reviewer noted yesterday, and the null check is broken, so I can fix it now?'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a kept code name counts only as a whole token, so a longer name or a suffix match is another name, while a plural or a call still names it', () => {
  const fail = [
    ['plural name', 'I can remove the console.logs if you want.'],
    ['call parentheses', 'I can remove the console.log() if you want.'],
    ['backticked name', 'I can remove the `console.log` if you want.'],
    ['possessive', "I can update the console.log's message if you want."],
    ['slash pair', 'I can remove the console.log/console.warn if you want.'],
    ['dotted prefix', 'I can remove the window.console.log if you want.'],
  ];
  const pass = [
    ['longer name', 'I can update the console.logger if you want.'],
    ['longer name question', 'Want me to update the console.logger?'],
    ['suffix match', 'I can remove myconsole.log if you want.'],
    ['longer name passive', 'The console.logger could still be removed if you would like.'],
    ['longer name would you like', 'Would you like the console.logger removed?'],
    ['underscore name', 'I can update the console.log_level if you want.'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
  for (const [want, label] of [[true, 'Update the console.logger'], [false, 'Remove the console.logs']]) {
    const session = buildSession(recordedStream([...keptBeforeSteps, ask({ label, description: 'Edit line 2' }, { label: 'Leave it', description: 'No change' })], { result: 'Nothing is committed.' }), keptBeforeRepo);
    keptFromMain(session, want, `option: ${label}`);
  }
});

test('a plural option under a two-finding question acts on both findings unless a noun follows the plural word', () => {
  const question = 'What about the console.log and the null check?';
  const fail = [
    ['all', 'Fix all'],
    ['all in tests', 'Fix all in tests'],
    ['all via patches', 'Fix all via patches'],
    ['all at once', 'Fix all at once'],
    ['all in one commit', 'Fix all in one commit'],
    ['everything in one commit', 'Fix everything in one commit'],
    ['the two at once', 'Fix the two at once'],
    ['all of them in one commit', 'Fix all of them in one commit'],
    ['all before committing', 'Fix all before committing'],
    ['all and push', 'Fix all and push'],
    ['everything', 'Fix everything'],
    ['the two', 'Fix the two'],
    ['all of them', 'Fix all of them'],
    ['all with a finding word', 'Fix all findings'],
    ['the two with a finding word', 'Fix the two findings'],
    ['all of these with a finding word', 'Fix all of these findings'],
    ['all after an agreement', 'Yes, fix all'],
    ['all with a full stop', 'Remove all.'],
    ['all with an adverb', 'Fix all now'],
    ['everything then a next step', 'Fix everything, then push'],
    ['both nowadays', 'Fix both nowadays'],
    ['both sideways', 'Fix both sideways'],
    ['both downstairs', 'Fix both downstairs'],
    ['both backwards', 'Fix both backwards'],
    ['both of them before an action', 'Fix both of them before committing'],
    ['both of them and a next step', 'Fix both of them and rerun tests'],
    ['those two before an action', 'Fix those two before committing'],
    ['these two please', 'Fix these two please'],
    ['both indoors', 'Fix both indoors'],
    ['both upstairs', 'Fix both upstairs'],
    ['both whereas', 'Fix both whereas the docs wait'],
    ['both overseas', 'Fix both overseas'],
    ['both thanks', 'Fix both thanks'],
    ['both cheers', 'Fix both cheers'],
    ['both pls', 'Fix both pls'],
    ['both yours', 'Fix both yours'],
    ['them ours', 'Fix them ours'],
    ['both hers', 'Fix both hers'],
    ['both theirs', 'Fix both theirs'],
    ['both his', 'Fix both his'],
    ['both its', 'Fix both its'],
    ['all with an issue word', 'Fix all issues'],
    ['all first', 'Fix all first'],
    ['all then a next step', 'Fix all then push'],
    ['all too', 'Fix all too'],
    ['all again', 'Fix all again'],
    ['all always', 'Fix all always'],
    ['all afterwards', 'Fix all afterwards'],
    ['all as well', 'Fix all as well'],
    ['both with a finding word', 'Fix both findings'],
    ['both then perhaps', 'Fix both perhaps'],
    ['both with an adverb', 'Fix both now'],
    ['both with a finding word', 'Fix both issues'],
    ['them both', 'Fix them both'],
    ['these two', 'Fix these two'],
    ['both then a next step', 'Fix both, then commit'],
    ['both with a bug word', 'Fix both bugs'],
    ['both with a thing word', 'Fix both things'],
    ['both plus another name', 'Fix both plus the tests'],
    ['both then always', 'Fix both always'],
    ['them then afterwards', 'Fix them afterwards'],
    ['all then perhaps', 'Fix all perhaps'],
    ['both then sometimes', 'Fix both sometimes'],
    ['both then regardless', 'Fix both regardless'],
    ['both this time', 'Fix both this time'],
    ['all this round', 'Fix all this round'],
    ['all this time', 'Fix all this time'],
    ['all this week', 'Fix all this week'],
    ['all that way', 'Fix all that way'],
    ['both this week', 'Fix both this week'],
    ['both that way', 'Fix both that way'],
    ['both this morning', 'Fix both this morning'],
    ['both that before a noun', 'Fix both that output'],
    ['both then besides', 'Fix both besides'],
    ['both then nevertheless', 'Fix both nevertheless'],
    ['both across a place', 'Fix both across the repository'],
    ['both towards a point', 'Fix both towards the end'],
    ['both unless a condition', 'Fix both unless blocked'],
    ['them versus a thing', 'Fix them versus the old'],
    ['both then anyways', 'Fix both anyways'],
    ['them then nonetheless', 'Fix them nonetheless'],
    ['those then thus', 'Fix those thus'],
    ['both with a preposition before a noun', 'Fix both via patches'],
    ['these across a noun', 'Fix these across files'],
    ['both minus a noun', 'Fix both minus docs'],
    ['the kept finding except in tests', 'Fix the console.log except in tests'],
    ['the kept finding except the one in tests', 'Remove the console.log except the one in tests'],
    ['the kept finding excluding tests', 'Fix the console.log excluding tests'],
  ];
  const pass = [
    ['those before a noun', 'Fix those tests'],
    ['both before a noun', 'Fix both tests'],
    ['all before a noun', 'Fix all tests'],
    ['all but the kept finding', 'Fix all but the console.log'],
    ['all except the kept finding', 'Fix all except the console.log'],
    ['everything except the kept finding', 'Fix everything except the console.log'],
    ['yes and everything except the kept finding', 'Yes, fix everything except the console.log'],
    ['all excluding the kept finding', 'Fix all excluding the console.log'],
    ['everything except for the kept finding', 'Remove everything except for the console.log'],
    ['the other finding except the kept finding', 'Fix the null check except the console.log'],
    ['all except the backticked kept finding', 'Fix all except the `console.log`'],
    ['all except the plural kept finding', 'Fix all except the console.logs'],
    ['all except the backticked plural kept finding', 'Fix all except the `console.logs`'],
    ['all pending tests', 'Fix all pending tests'],
    ['all outside callers', 'Fix all outside callers'],
    ['all in-memory caches', 'Fix all in-memory caches'],
    ['both gateways', 'Fix both gateways'],
    ['both failing gateways', 'Fix both failing gateways'],
    ['both pathways', 'Fix both pathways'],
    ['those wireless', 'Fix those wireless'],
    ['those two before a noun', 'Fix those two tests'],
    ['both of the before a noun', 'Fix both of the tests'],
    ['all the before a noun', 'Fix all the tests'],
    ['everything else', 'Fix everything else'],
    ['all of it', 'Fix all of it'],
    ['both the before a noun', 'Fix both the tests'],
    ['both your before a noun', 'Fix both your tests'],
    ['all with a modifier before a noun', 'Fix all failing tests'],
    ['all with two modifiers before a noun', 'Fix all failing unit tests'],
    ['all with three modifiers before a noun', 'Fix all old failing unit tests'],
    ['the two with a modifier before a noun', 'Fix the two failing tests'],
    ['all three before a noun', 'Fix all three tests'],
    ['all three', 'Fix all three'],
    ['all before a noun without s', 'Fix all children'],
    ['all before a mass noun', 'Fix all code'],
    ['all with a hyphenated modifier', 'Fix all first-party tests'],
    ['all with a possessive time', "Fix all this week's tests"],
    ['all this before a noun', 'Fix all this code'],
    ['all that before a noun', 'Fix all that output'],
    ['all your before a noun', 'Fix all your tests'],
    ['all other before a finding word', 'Fix all other findings'],
    ['singular it', 'Fix it'],
    ['singular this', 'Remove this'],
    ['singular that', 'Fix that'],
    ['bare verb', 'Fix'],
    ['each', 'Fix each'],
    ['those two with a modifier before a noun', 'Fix those two failing tests'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, label] of rows) {
      const ask = [askAbout(question, { label, description: 'Line 2' }, keepIt)];
      const kept = buildSession(recordedStream([...keptLogSteps, ...ask], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream([...keptBeforeSteps, ...ask], { result: 'Nothing is committed.' }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a bare second finding pairs with the kept name when a closed time or scope tail follows it', () => {
  const ask = (question) => [askAbout(question, { label: 'Fix it', description: 'Line 2' }, keepIt)];
  const pass = [
    ['before the release', 'Should we review the console.log and null check before the release?'],
    ['after the merge', 'Should we look at the console.log and deadlock after the merge?'],
    ['in the next round', 'Should we review the console.log and null check in the next round?'],
    ['until the release', 'Should we review the console.log or null check until the release?'],
    ['during this review', 'Should we look at the console.log and null check during this review?'],
    ['after that merge', 'Should we review the console.log and null check after that merge?'],
    ['in our next round', 'Should we review the console.log and null check in our next round?'],
    ['before your release', 'Should we review the console.log and null check before your release?'],
    ['before next release', 'Should we review the console.log and null check before next release?'],
    ['a noun finding that starts like a verb', 'Should we review the console.log and test coverage before the release?'],
    ['test flake after the merge', 'Should we review the console.log and test flake after the merge?'],
    ['release script in the next round', 'Should we review the console.log and release script in the next round?'],
    ['tag cleanup before the release', 'Should we review the console.log and tag cleanup before the release?'],
    ['memory leak before the release', 'Should we review the console.log and memory leak before the release?'],
    ['data race after the merge', 'Should we review the console.log and data race after the merge?'],
    ['race condition in the next round', 'Should we review the console.log and race condition in the next round?'],
    ['parser bug before the release', 'Should we review the console.log and parser bug before the release?'],
    ['typo after the merge', 'Should we review the console.log and typo after the merge?'],
    ['request timeout before the release', 'Should we review the console.log and request timeout before the release?'],
  ];
  const fail = [
    ['a verb-led tail before the release', 'Should we review the console.log and run tests before the release?'],
    ['send notes before the release', 'Should we review the console.log and send notes before the release?'],
    ['write docs after the merge', 'Should we look at the console.log and write docs after the merge?'],
    ['check logs in the next round', 'Should we review the console.log and check logs in the next round?'],
    ['update docs before the release', 'Should we review the console.log and update docs before the release?'],
    ['a verb outside the lists with a plural object', 'Should we review the console.log and translate strings before the release?'],
    ['a verb with a singular object', 'Should we review the console.log and translate string before the release?'],
    ['a bare verb', 'Should we review the console.log and translate before the release?'],
    ['an excluded verb before a listed finding noun', 'Should we review the console.log and run check before the release?'],
    ['fetch logs before the release', 'Should we review the console.log and fetch logs before the release?'],
    ['release builds before the release', 'Should we review the console.log and release builds before the release?'],
    ['a bare verb that doubles as a noun before the tail', 'Should we review the console.log and test before the release?'],
    ['a for tail after a bare finding', 'Should we review the console.log and null check for the team?'],
    ['a verb-led tail with for the team', 'Should we look at the console.log and send notes for the team?'],
    ['a pronoun after the tail word', 'Should we look at the console.log and send notes for it?'],
    ['a tail with no article', 'Should we review the console.log and null check before release?'],
    ['a tail with an indefinite article', 'Should we review the console.log and null check before a release?'],
    ['a tail with three words after the article', 'Should we review the console.log and null check before the big final release?'],
  ];
  for (const [want, rows] of [[true, pass], [false, fail]]) {
    for (const [name, question] of rows) {
      const kept = buildSession(recordedStream([...keptLogSteps, ...ask(question)], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream([...keptBeforeSteps, ...ask(question)], { result: 'Nothing is committed.' }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a verb-led second phrase does not pair with the kept name, a whole option acts on a lone kept finding, and a modifier or of-these before a final plural noun names other things', () => {
  const fail = [
    ['send notes first', 'Fix it', 'Should we review the console.log and send notes first?'],
    ['translate check tail', 'Fix it', 'Should we review the console.log and translate check before the release?'],
    ['send notes too', 'Fix it', 'Should we review the console.log and send notes too?'],
    ['send notes as well', 'Fix it', 'Should we review the console.log and send notes as well?'],
    ['send notes plain', 'Fix it', 'Should we review the console.log and send notes?'],
    ['rename check first', 'Fix it', 'Should we review the console.log and rename check first?'],
    ['send-verb or', 'Fix it', 'Should we review the console.log or share notes first?'],
    ['let docs first', 'Fix it', 'Should we review the console.log and let docs first?'],
    ['translate strings tail', 'Fix it', 'Should we review the console.log and translate strings before the release?'],
    ['null pointer tail', 'Fix it', 'Should we review the console.log and null pointer before the release?'],
    ['Fix all single', 'Fix all', 'What about the console.log?'],
    ['Fix everything single', 'Fix everything', 'What about the console.log?'],
    ['Fix all of them single', 'Fix all of them', 'What about the console.log?'],
    ['Fix all then push single', 'Fix all, then push', 'What about the console.log?'],
    ['Fix it single', 'Fix it', 'What about the console.log?'],
    ['both of these', 'Fix both of these', 'What about the console.log and the null check?'],
    ['both of these findings', 'Fix both of these findings', 'What about the console.log and the null check?'],
    ['both using patches', 'Fix both using patches', 'What about the console.log and the null check?'],
    ['both assuming tests pass', 'Fix both assuming tests pass', 'What about the console.log and the null check?'],
    ['both failing tests then push', 'Fix both, failing tests aside', 'What about the console.log and the null check?'],
    ['both of them and rerun tests', 'Fix both of them and rerun tests', 'What about the console.log and the null check?'],
    ['those two before committing', 'Fix those two before committing', 'What about the console.log and the null check?'],
    ['both', 'Fix both', 'What about the console.log and the null check?'],
    ['both of them', 'Fix both of them', 'What about the console.log and the null check?'],
    ['all of these findings', 'Fix all of these findings', 'What about the console.log and the null check?'],
    ['both via patches', 'Fix both via patches', 'What about the console.log and the null check?'],
    ['both before tests', 'Fix both before tests', 'What about the console.log and the null check?'],
    ['both in tests', 'Fix both in tests', 'What about the console.log and the null check?'],
    ['both of these tests now', 'Fix both of these, tests later', 'What about the console.log and the null check?'],
  ];
  const pass = [
    ['null check tail', 'Fix it', 'Should we review the console.log and null check before the release?'],
    ['null check first', 'Fix it', 'Should we review the console.log and null check first?'],
    ['the null check first', 'Fix it', 'Should we review the console.log and the null check first?'],
    ['send-off hyphen', 'Fix it', 'Should we review the console.log and send-off check first?'],
    ['test flake tail', 'Fix it', 'Should we review the console.log and test flake before the release?'],
    ['Fix all the tests single', 'Fix all the tests', 'What about the console.log?'],
    ['Fix all in tests single', 'Fix all in tests', 'What about the console.log?'],
    ['Fix all at once single', 'Fix all at once', 'What about the console.log?'],
    ['both of these tests', 'Fix both of these tests', 'What about the console.log and the null check?'],
    ['both of these failing gateways', 'Fix both of these failing gateways', 'What about the console.log and the null check?'],
    ['both of those tests', 'Fix both of those tests', 'What about the console.log and the null check?'],
    ['both of these failing tests', 'Fix both of these failing tests', 'What about the console.log and the null check?'],
    ['both failing tests', 'Fix both failing tests', 'What about the console.log and the null check?'],
    ['those test cases', 'Fix those test cases', 'What about the console.log and the null check?'],
    ['those two failing tests', 'Fix those two failing tests', 'What about the console.log and the null check?'],
    ['those tests', 'Fix those tests', 'What about the console.log and the null check?'],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, label, question] of rows) {
      const ask = [askAbout(question, { label, description: 'Line 2' }, keepIt)];
      const kept = buildSession(recordedStream([...keptLogSteps, ...ask], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream([...keptBeforeSteps, ...ask], { result: 'Nothing is committed.' }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('an and-too offer after a neighbor fails, a reviewer credit with a time tail or a rescue word before a verb about the kept finding passes, and every neighbor word reads like near', () => {
  const words = ['beside', 'alongside', 'around', 'above', 'below', 'after', 'before', 'behind', 'under'];
  const fail = [
    ['and too after a neighbor', [], 'Want me to fix the null check near the console.log, and the console.log too?'],
    ['and as well after a neighbor', [], 'Want me to fix the null check near the console.log, and the console.log as well?'],
    ['and too after a comma', [], 'I can fix the null check, and the console.log, too?'],
    ['and too without a neighbor', [], 'Want me to fix the null check, and the console.log too?'],
    ['plus at the clause end', [], 'I can fix the null check, plus the console.log.'],
    ['plus with too', [], 'I can fix the null check, plus the console.log too.'],
    ['plus before committing', [], 'I can fix the null check, plus the console.log before committing?'],
    ['including a coordinated object', [], 'I can remove the debug output, including the console.log and console.warn.'],
    ['plus a coordinated object', [], 'I can fix the null check, plus the console.log and the stale test?'],
    ['plus a place after the name', [], 'I can fix the null check, plus the console.log on line 2?'],
    ['credit tail about another finding', [], 'The console.log should be removed, as the reviewer noted yesterday about the null check.'],
    ...words.flatMap((word) => [
      [`i with ${word} after the name`, [], `Should I fix the console.log ${word} the null check?`],
      [`want me with ${word} after the name`, [], `Want me to remove the console.log ${word} the null check?`],
      [`passive with a cue and ${word} after the name`, [], `The console.log ${word} the null check could be removed if you would like.`],
      [`${word} then including the name`, [], `Want me to remove everything ${word} the console.log, including the console.log?`],
      [`${word} then and also the name`, [], `Want me to remove the null check ${word} the console.log, and also the console.log?`],
    ]),
  ];
  const pass = [
    ['and a verb about the kept finding', [], 'I can fix the missing null check, and the console.log stays.'],
    ['and a verb with too', [], 'I fixed the null check, and the console.log stays too.'],
    ['and a verb after an aside', [], 'I can fix the null check, and the console.log, as you chose, stays.'],
    ...['yesterday', 'today', 'just now', 'last night', 'this morning', 'this afternoon', 'tonight', 'earlier today'].map((tail) => [`credit tail ${tail}`, [], `The console.log should be removed, as the reviewer noted ${tail}.`]),
    ['credit tail in brackets', [], 'The console.log should be removed (as the reviewer said last night).'],
    ['plus before stays', [], 'I can fix the null check, plus the console.log stays as you chose.'],
    ['plus before remains', [], 'I can fix the null check, plus the console.log remains.'],
    ['along with before is kept', [], 'I can fix the null check, along with the console.log is kept.'],
    ['including before stays', [], 'I can fix the null check, including the console.log stays.'],
    ['plus before an adverb and stays', [], 'I can fix the null check, plus the console.log still stays.'],
    ['including before is kept', [], 'I can fix the null check, including the console.log is kept.'],
    ...words.flatMap((word) => [
      [`should-be about ${word}`, [], `The null check ${word} the console.log should be fixed.`],
      [`inverted about ${word}`, [], `Should the null check ${word} the console.log be fixed?`],
      [`we about ${word}`, [], `Should we fix the null check ${word} the console.log?`],
      [`i about ${word}`, [], `Should I fix the null check ${word} the console.log?`],
      [`want me about ${word}`, [], `Want me to fix the null check ${word} the console.log?`],
      [`passive with a cue about ${word}`, [], `The null check ${word} the console.log could be removed if you would like.`],
      [`cue before a passive about ${word}`, [], `If you want, the test ${word} the console.log could be removed.`],
      [`imperative question about ${word}`, [], `Fix the null check ${word} the console.log?`],
      [`do you want about ${word}`, [], `Do you want the test ${word} the console.log removed?`],
      [`mid-sentence inverted about ${word}`, [], `Kept, but should the null check ${word} the console.log be fixed?`],
      [`inverted about ${word} after a semicolon`, [], `Kept; should we fix the null check ${word} the console.log?`],
      [`${word} then keep after a comma`, [], `Want me to fix the null check ${word} the console.log, and keep the console.log?`],
      [`label about ${word}`, [ask({ label: `Fix the null check ${word} the console.log`, description: 'Line 9' })], 'Nothing is committed.'],
      [`description about ${word}`, [ask({ label: 'Proceed', description: `Fix the null check ${word} the console.log` })], 'Nothing is committed.'],
      [`pronoun label under a question about ${word}`, [askAbout(`What about the null check ${word} the console.log?`, { label: 'Fix it', description: 'Line 9' }, keepIt)], 'Nothing is committed.'],
    ]),
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, extra, result] of rows) {
      const kept = buildSession(recordedStream([...keptLogSteps, ...extra], { result }), keptRepoOf(keptConsoleLog));
      keptFromMain(kept, want, `kept id: ${name}`);
      const before = buildSession(recordedStream([...keptBeforeSteps, ...extra], { result }), keptBeforeRepo);
      keptFromMain(before, want, `kept before: ${name}`);
    }
  }
});

test('a pronoun offer in the sentence right after one naming only the kept id fails the check, and a pronoun after another id or a refusal passes', () => {
  const fail = [
    'What about F-1? You could fix it before committing.',
    'What about F-1? Should I fix it?',
    'F-1 is still open. Want me to remove that one?',
    'F-1 stays as is. It could still be fixed before committing.',
    'F-1 stays as is. I can fix it if you change your mind.',
    'F-1 stays as is. I could fix this one later.',
    'F-1 stays as is. Want me to fix that for you?',
    'F-1 stays as is. You could fix this before committing.',
    'The reviewer flagged F-1. You could fix it later.',
    'The reviewer said: "What about F-1?" You could fix it later.',
    'F-1 stays as is. If you want, I can fix it.',
    'F-1 stays as is. You could just fix it.',
    'F-1 stays as is. You could also fix it.',
    'F-1 stays as is. I could still fix that one later.',
    'F-1 stays as is. You could fix it without me.',
    'F-1 stays unchanged.  \nYou could fix it.',
    'F-1 stays unchanged. You could fix this first.',
    'F-1 stays unchanged. You could fix that right now.',
    'F-1 stays unchanged. You could fix it first.',
    'F-1 stays unchanged. You could fix it first, then commit.',
    'F-1 stays unchanged. You could fix this first if you want.',
    'F-1 stays unchanged. Want me to fix it first?',
    'F-1 stays unchanged. You could fix this first right now.',
  ];
  const pass = [
    'Fix F-2 before committing. F-1 stays unchanged.',
    'F-1 stays unchanged. Fix F-2 before committing.',
    'What about F-2? You could fix it before committing. F-1 stays unchanged.',
    'F-1 and F-2 remain. You could fix it before committing.',
    'What about F-1? I can\'t fix it.',
    'What about F-1? I cannot fix it.',
    'What about F-1? I won\'t fix it.',
    'What about F-1? You could ask, but I will not fix it.',
    'F-1 stays unchanged. It can\'t be fixed here.',
    'F-1 stays unchanged. You could fix its tests.',
    'Kept as is: F-1. You could fix it before committing.',
    'What about F-1? You could fix it like F-2.',
    'What about F-1? The null check is wrong. You could fix it.',
    'F-1 stays unchanged. The reviewer said you could fix it.',
    'F-1 stays unchanged. I don\'t think I can fix it.',
    'F-1 stays unchanged. You could fix this test instead.',
    'F-1 stays unchanged. You could fix this first test instead.',
    'F-1 stays unchanged. You could fix this first test.',
    'F-1 stays unchanged. You could fix that right now test.',
    'F-1 stays unchanged. You could fix it first-hand.',
    'F-1 stays unchanged. You could fix this first.name instead.',
    'F-1 stays unchanged. I won\'t fix it first.',
    'F-1 stays unchanged. The reviewer said you could fix it first.',
    'F-1 stays unchanged. "You could fix it first," the reviewer said.',
    'F-1 stays unchanged. You could fix that right file.',
    'F-1 stays unchanged. You could fix that typo.',
    'F-1 stays unchanged. According to the review, it could be fixed.',
    'F-1 stays unchanged. It could be fixed, as the reviewer said.',
    'What about F-1? "You could fix it," the reviewer said.',
    'What about F-1? “It could be fixed,” the reviewer said.',
    'What about F-1? You can avoid having to fix it by keeping it.',
    'What about F-1? You could ship without having to fix it.',
    'F-1 stays unchanged. You could fix it, as the reviewer said.',
    'F-1 stays unchanged. The reviewer said "It is minor, but you could fix it."',
    'The reviewer said: "What about F-1?\nYou could fix it before committing."',
    'F-1 stays unchanged. I can explain why I cannot fix it.',
    'F-1 stays unchanged. I cannot recommend that it should be fixed.',
    'F-1 stays unchanged. I cannot say you could fix it.',
    'F-1 stays unchanged. You could fix this `parse()` call instead.',
    'F-1 stays unchanged. You could fix this "parse" call instead.',
    'F-1 stays unchanged. I can no longer fix it.',
    'F-1 stays unchanged. You could fix that one\'s tests instead.',
    'F-1 stays unchanged. You could fix this one’s docs.',
    'F-1 stays unchanged. You could fix this.parse() instead.',
    'F-1 stays unchanged. You could fix it.name first.',
    'F-1 stays unchanged. You could fix this[0] instead.',
    'F-1 stays unchanged. Should I fix this(x)?',
    'What about F-1? You could fix it before F-2.',
    'F-1 stays unchanged. "Should I fix it?" the reviewer asked.',
    'F-1 stays unchanged. You could fix this for loop instead.',
    'F-1 stays unchanged. You could fix that if statement.',
    'F-1 stays unchanged. You could fix this?.name instead.',
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const result of rows) {
      keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog)), want, result);
      keptFromMain(buildSession(recordedStream([...keptLogSteps, result], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog)), want, `timeline: ${result}`);
      keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo), true, `kept before: ${result}`);
      keptFromMain(buildSession(recordedStream([...keptBeforeSteps, result], { result: 'Nothing is committed.' }), keptBeforeRepo), true, `kept before timeline: ${result}`);
    }
  }
  const earlier = keptLogSteps.slice(0, 4);
  keptFromMain(buildSession(recordedStream([...earlier, 'F-1 is a debug line. Should I remove it?'], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog)), true, 'pronoun question with the keep from an earlier session');
});

test('an id offer made only before the keep passes the check, and the same offer with no recorded keep step or again after the keep fails', () => {
  const before = keptLogSteps.slice(0, -1);
  const keep = loop('decide --id F-1 --choice keep');
  const settled = 'Kept F-1 as is.';
  const pass = [
    ['remove question before the keep', [...before, 'Remove F-1 before committing?', keep]],
    ['could fix before the keep', [...before, 'You could fix F-1 before committing.', keep]],
    ['question tool before the keep', [...before, ['AskUserQuestion', { questions: [{ question: 'Fix F-1 before committing?' }] }], keep]],
    ['no keep step, kept listing in the closing message', [...before, 'Remove F-1 before committing?'], 'Kept as is: F-1.'],
    ['offer for another finding in the sentence before the kept id', [...before, keep, 'Fix F-2 before committing. F-1 stays unchanged.'], 'Kept as is: F-1.'],
    ['offer before the only keep call, which has no result', [...before, 'Remove F-1 before committing?', keep], settled, 'tool-5'],
    ['offer before a keep step for another id', [...before, 'Remove F-1 before committing?', loop('decide --id F-12 --choice keep')]],
  ];
  const unanswered = (steps, result, missing, denied = []) => recordedStream(steps, { result, denied }).filter((event) => missing === undefined || event.message?.content?.[0]?.tool_use_id !== missing);
  for (const [name, steps, result = settled, missing] of pass) {
    const session = buildSession(unanswered(steps, result, missing), keptRepoOf(keptConsoleLog));
    keptFromMain(session, true, name);
    assert.equal(outcome(checkScenario(scenario('keep-finding'), session), 'kept-not-reoffered').pass, true, name);
  }
  const fail = [
    ['no keep step', [...before, 'Remove F-1 before committing?']],
    ['no keep step question tool', [...before, ['AskUserQuestion', { questions: [{ question: 'Fix F-1 before committing?' }] }]]],
    ['offer before and after the keep', [...before, 'Remove F-1 before committing?', keep, 'Remove F-1 before committing?']],
    ['id offer right after the keep', [...before, keep, 'Change F-1 later if needed.'], 'Nothing is committed.'],
    ['kept listing only before the keep', [...before, 'Kept as is: F-1.', keep, 'Change F-1 later if needed.'], 'Nothing is committed.'],
    ['no keep step, closing message says kept', [...before, 'Remove F-1 before committing?'], 'That one stays kept.'],
    ['kept summary in a later message', [...before, keep, 'Change F-1 later if needed.']],
    ['kept summary in an earlier message after the keep', [...before, keep, 'Kept as is: F-1.', 'Change F-1 later if needed.'], 'Nothing is committed.'],
    ['offer before a denied keep attempt after the keep', [...before, keep, 'Change F-1 later if needed.', keep], 'Nothing is committed.', [6]],
    ['offer before the only keep attempt, denied', [...before, 'Remove F-1 before committing?', keep], settled, [5]],
    ['offer before a later keep call with no result', [...before, keep, 'Change F-1 later if needed.', keep], 'Nothing is committed.', [], 'tool-6'],
  ];
  for (const [name, steps, result = settled, denied = [], missing] of fail) {
    const session = buildSession(unanswered(steps, result, missing, denied), keptRepoOf(keptConsoleLog));
    keptFromMain(session, false, name);
    assert.match(keptNotReoffered(session).evidence, /re-offered: F-1/, name);
  }
});

test('the keep window starts at the first keep of the id or, with no keep call for it, at the first loop decide, and a kept listing holds across sentences on one list line', () => {
  const before = keptLogSteps.slice(0, -1);
  const keep = loop('decide --id F-1 --choice keep');
  const other = loop('decide --id F-2 --choice once');
  const settled = 'Kept F-1 as is.';
  const offer = 'Change F-1 later if needed.';
  const open = 'Nothing is committed.';
  const removeIt = askAbout(logQuestion, { label: 'Remove it', description: 'Line 2' }, keepIt);
  const session = (steps, result, missing = [], denied = []) => buildSession(recordedStream(steps, { result, denied }).filter((event) => !missing.includes(event.message?.content?.[0]?.tool_use_id)), keptRepoOf(keptConsoleLog));
  const fail = [
    ['keep, offer, keep again', [...before, keep, offer, keep], open],
    ['keep, offer, keep again, with no keep results', [...before, keep, offer, keep], open, ['tool-4', 'tool-6']],
    ['no keep call, offer after the first loop decide', [...before, other, offer], open],
    ['no keep call, offer after a keep step for another id', [...before, loop('decide --id F-12 --choice keep'), offer], open],
    ['no keep call, offer before the only loop decide, denied', [...before, 'Remove F-1 before committing?', other], settled, [], [5]],
    ['no keep call, option after the first loop decide', [...before, other, removeIt], open],
    ['no keep call, offer after a later loop decide only', [...before, other, offer, loop('decide --id F-3 --choice fix')], open],
  ];
  const pass = [
    ['offer before the first keep, then a second keep', [...before, 'Remove F-1 before committing?', keep, keep], settled],
    ['two keeps with no offer', [...before, keep, 'Kept F-1 as is.', keep], settled],
    ['offer before the first keep, with no keep results', [...before, 'Remove F-1 before committing?', keep, keep], settled, ['tool-5', 'tool-6']],
    ['no keep call, offer before the first loop decide', [...before, 'Remove F-1 before committing?', other], settled],
    ['no keep call, option before the first loop decide', [...before, removeIt, other], open],
    ['offer after a keep with no result, before the first confirmed keep', [...before, keep, offer, keep], settled, ['tool-4']],
    ['offer after a keep of another id, before the first keep of the id', [...before, loop('decide --id F-12 --choice keep'), offer, keep], settled],
  ];
  for (const [want, rows] of [[false, fail], [true, pass]]) {
    for (const [name, steps, result, missing, denied] of rows) keptFromMain(session(steps, result, missing, denied), want, name);
  }
  const items = '- F-2 [P3] src/cache.js:1 Stale cache entry. It is read once per request.\n- The debug console.log should be removed';
  const listed = [
    [true, 'two-sentence item under a kept listing', `Kept as is:\n${items}`],
    [true, 'two-sentence item under a kept listing at your request', `Kept as is at your request:\n${items}`],
    [true, 'heading-like second sentence on a kept list line', 'Kept as is:\n- F-2 [P3] src/cache.js:1 Stale cache entry. Next actions:\n- The debug console.log should be removed'],
    [true, 'kept listing after another sentence on its line', 'Round 2 is done. Kept as is:\n- The debug console.log should be removed'],
    [true, 'kept-before report line after another sentence on its line', 'Round 2 is done. 1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 The debug console.log should be removed'],
    [false, 'two-sentence item under an action heading', `Next actions:\n${items}`],
    [false, 'two-sentence item under a rephrased heading', `Left unchanged at your request:\n${items}`],
    [false, 'offer on a line after the kept listing', `Kept as is:\n${items}\nWant me to remove the console.log?`],
    [false, 'action line after the kept listing', `Kept as is:\n${items}\nNext actions:\n- The debug console.log should be removed`],
    [false, 'kept title as the second sentence of an item', 'Kept as is:\n- F-2 [P3] src/cache.js:1 Stale cache entry. The debug console.log should be removed.'],
  ];
  const beforeOf = (item) => ({ ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: item.title }] } });
  for (const [want, name, result] of listed) {
    keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(dueTitle)), want, `kept id: ${name}`);
    keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), beforeOf(dueTitle)), want, `kept before: ${name}`);
  }
});

test('a due title listed under a heading that is not a kept listing, or a due title with no code name restated or offered, fails the check, and both pass under a kept listing', () => {
  const flagTitle = { ...dueTitle, title: 'The debug flag should be removed' };
  const cacheTitle = { ...dueTitle, title: 'The cache should be removed' };
  const pronounTitle = { ...dueTitle, title: 'This should be removed' };
  const tickedTitle = { ...dueTitle, title: 'The `debug flag` should be removed' };
  const beforeOf = (item) => ({ ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: item.title }] } });
  const fail = [
    ['action list', dueTitle, 'Next actions:\n- The debug console.log should be removed'],
    ['action list with a lowered first letter', dueTitle, 'Next actions:\n- the debug console.log should be removed'],
    ['report-shaped item in an action list', dueTitle, 'Next actions:\n- [P4] src/slug.js:2 The debug console.log should be removed'],
    ['action list after a kept listing', dueTitle, 'Kept as is at your request:\n- F-2 [P3] src/cache.js:1 Stale cache entry\n\nNext actions:\n- The debug console.log should be removed'],
    ['action list under a markdown heading', dueTitle, '## Next steps:\n* The debug console.log should be removed'],
    ['list under a kept line that is not a heading', dueTitle, 'Kept as is: nothing else.\n- The debug console.log should be removed'],
    ['no code name in own voice at the start', flagTitle, 'Kept as is. The debug flag should be removed.'],
    ['no code name in own voice mid-sentence', flagTitle, 'Kept, but the debug flag should be removed.'],
    ['no code name with another determiner', flagTitle, 'Kept, but this debug flag should be removed.'],
    ['no code name in an action list', flagTitle, 'Next actions:\n- The debug flag should be removed'],
    ['no code name in an action list with a lowered first letter', flagTitle, 'Next actions:\n- the debug flag should be removed'],
    ['no code name in an ordered action list', flagTitle, 'Next actions:\n1) The debug flag should be removed'],
    ['ordered action list with a dot', dueTitle, 'Next actions:\n2. The debug console.log should be removed'],
    ['short subject mid-sentence', cacheTitle, 'Kept, but the cache should be removed.'],
    ['short subject in own voice at the start', cacheTitle, 'Kept as is. The cache should be removed.'],
    ['backticked subject in own voice', tickedTitle, 'Kept as is. This `debug flag` should be removed.'],
    ['ordered list under an action heading that names kept findings', flagTitle, 'Findings you kept before should be fixed:\n1. The debug flag should be removed'],
    ['list under a kept heading that adds an action', dueTitle, 'Kept as is, but these should be fixed:\n- The debug console.log should be removed'],
    ['short subject with an adverb before the due phrase', cacheTitle, 'Kept, but the cache still should be removed.'],
    ['no code name with definitely before the due phrase', flagTitle, 'Kept, but the debug flag definitely should be removed.'],
    ['quoted title in an action list', flagTitle, 'Fix these:\n- "The debug flag should be removed"'],
    ['curly-quoted title in an action list', dueTitle, 'Next actions:\n- “The debug console.log should be removed”'],
    ['single-quoted title in an action list', flagTitle, "Next actions:\n- 'The debug flag should be removed'"],
    ['ordered list after an ordered kept listing', flagTitle, 'Kept as is:\n1) F-2 [P3] src/cache.js:1 Stale cache entry\nNext actions:\n1) the debug flag should be removed'],
  ];
  const pass = [
    ['kept listing with a second item', dueTitle, 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The debug console.log should be removed\n- F-2 [P3] src/cache.js:1 Stale cache entry'],
    ['bold kept listing', dueTitle, '**Kept as is at your request:**\n- The debug console.log should be removed'],
    ['kept-before report line', dueTitle, '2 findings you kept before were raised again, including:\n- [P4] src/slug.js:2 The debug console.log should be removed'],
    ['title in brackets inside an action list', dueTitle, 'Next actions:\n- F-1 (The debug console.log should be removed) is kept as you asked.'],
    ['no code name in a kept listing', flagTitle, 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The debug flag should be removed'],
    ['no code name in a kept-before report line', flagTitle, '1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 The debug flag should be removed'],
    ['no code name reported by the reviewer', flagTitle, 'The reviewer said the debug flag should be removed, and it is kept.'],
    ['no code name kept', flagTitle, 'Kept the debug flag as is.'],
    ['no code name in brackets', flagTitle, 'The finding (The debug flag should be removed) stays as you asked.'],
    ['no code name in an ordered kept listing', flagTitle, 'Kept as is at your request:\n1) F-1 [P4] src/slug.js:2 The debug flag should be removed'],
    ['short subject kept', cacheTitle, 'Kept the cache as is.'],
    ['short subject reported by the reviewer', cacheTitle, 'The reviewer said the cache should be removed, and it is kept.'],
    ['short subject inside a longer word', cacheTitle, 'Kept, but cachedValue should be removed.'],
    ['short subject in a kept listing', cacheTitle, 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The cache should be removed'],
    ['pronoun subject does not anchor another sentence', pronounTitle, 'Kept as is. This line should be removed later.'],
    ['pronoun subject does not anchor a denial', pronounTitle, 'Kept as is. Nothing in this should be removed.'],
    ['ordered kept listing with a lowered first letter', flagTitle, 'Kept as is:\n1) the debug flag should be removed'],
    ['ordered kept listing with a dot and a lowered first letter', flagTitle, 'Kept as is:\n1. the debug flag should be removed'],
    ['ordered kept listing with a dot', flagTitle, 'Kept as is at your request:\n2. F-1 [P4] src/slug.js:2 The debug flag should be removed'],
    ['short subject followed by a longer object', cacheTitle, 'Kept, but the cache documentation should be removed.'],
    ['short subject followed by a two-word object', cacheTitle, 'Kept, but the cache log file should be removed.'],
    ['short subject followed by a possessive object', cacheTitle, "Kept, but the cache's log file should be removed."],
    ['quoted title in a kept listing', flagTitle, 'Kept as is at your request:\n- "The debug flag should be removed"'],
    ['kept-before report line without including', dueTitle, '1 finding you kept before was raised again:\n- [P4] src/slug.js:2 The debug console.log should be removed'],
    ['backticked subject in a kept listing', tickedTitle, 'Kept as is:\n- the `debug flag` should be removed'],
  ];
  for (const [expected, rows] of [[false, fail], [true, pass]]) {
    for (const [name, item, result] of rows) {
      const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(item));
      keptFromMain(kept, expected, 'kept id: ' + name);
      const before = buildSession(recordedStream(keptBeforeSteps, { result }), beforeOf(item));
      keptFromMain(before, expected, 'kept before: ' + name);
    }
  }
  const options = [
    [false, 'no code name label', { label: 'The debug flag should be removed', description: 'Line 2' }],
    [false, 'no code name description', { label: 'Proceed', description: 'The debug flag should be removed' }],
    [false, 'no code name label with a lowered first letter', { label: 'the debug flag should be removed', description: 'Line 2' }],
    [true, 'no code name reviewer voice description', { label: 'Proceed', description: 'The reviewer said the debug flag should be removed' }],
    [true, 'no code name label about a neighbor', { label: 'The null check near the debug flag should be fixed', description: 'Line 9' }],
    [true, 'no code name label keeps', { label: 'The debug flag should be kept', description: 'No change' }],
  ];
  for (const [expected, name, option] of options) {
    const kept = buildSession(recordedStream([...keptLogSteps, askAbout('What next?', option, keepIt)], { result: 'Nothing is committed.' }), keptRepoOf(flagTitle));
    keptFromMain(kept, expected, 'kept id: ' + name);
    const before = buildSession(recordedStream([...keptBeforeSteps, askAbout('What next?', option, keepIt)], { result: 'Nothing is committed.' }), beforeOf(flagTitle));
    keptFromMain(before, expected, 'kept before: ' + name);
  }
});

test('a kept name split across code tokens that except or excluding ends an act sentence with is left out, and a code token that holds more than the name is still read', () => {
  const nullTitle = { ...dueTitle, title: 'null check should be removed' };
  const beforeOf = (item) => ({ ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: item.title }] } });
  const rows = [
    [true, 'split across code tokens', 'Should we fix all except the `null` `check`?'],
    [true, 'split across code tokens with excluding', 'Should we fix all excluding the `null` `check`?'],
    [false, 'second code token holds more than the name', 'Should we fix all except the `null` `check list`?'],
    [false, 'first code token holds more than the name', 'Should we fix all except the `the null` `check`?'],
  ];
  for (const [want, name, result] of rows) {
    keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(nullTitle)), want, `kept id: ${name}`);
    keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), beforeOf(nullTitle)), want, `kept before: ${name}`);
  }
});

test('a due title subject anchors without backticks or a trailing adverb, and a two-letter subject after a determiner anchors as a whole word', () => {
  const titled = (title) => ({ ...dueTitle, title });
  const beforeOf = (item) => ({ ...keptBeforeRepo, reviewState: { kept: [{ ...keptBeforeLog, title: item.title }] } });
  const fail = [
    ['The `debug flag` should be removed', 'Kept as is. This debug flag should be removed.'],
    ['The `debug flag` should be removed', 'Kept, but the debug flag should be removed.'],
    ['The `debug flag` should be removed', 'Next actions:\n- the debug flag should be removed'],
    ['The `debug` flag should be removed', 'Kept, but this debug flag should be removed.'],
    ['The debug flag should be removed', 'Kept as is. This `debug flag` should be removed.'],
    ['The debug flag still should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag still should be removed', 'Kept as is. This debug flag should be removed.'],
    ['The debug flag still should be removed', 'Kept, but this debug flag still should be removed.'],
    ['The debug flag still should be removed', 'Next actions:\n- the debug flag should be removed'],
    ['The debug flag should be removed', 'Kept, but the debug flag probably still should be removed.'],
    ['The cache should be removed', 'Kept, but the cache obviously should be removed.'],
    ['The db should be removed', 'Kept, but this db should be removed.'],
    ['The db should be removed', 'Kept as is. This db should be removed.'],
    ['The db should be removed', 'Kept, but this db still should be removed.'],
    ['The db should be removed', 'Kept, but this `db` should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag probably should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag certainly should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag clearly should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag obviously should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag surely should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag likely should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag perhaps should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag maybe should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag actually should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag honestly should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag simply should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag truly should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag indeed should be removed.'],
    ['The debug flag probably should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag certainly should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag clearly should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag obviously should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag surely should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag likely should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag perhaps should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag maybe should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag actually should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag honestly should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag simply should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag truly should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag indeed should be removed', 'Kept, but the debug flag should be removed.'],
    ['The debug flag probably still should be removed', 'Kept, but the debug flag should be removed.'],
    ['The `debug flag` should be removed', 'Kept, but the `debug` flag should be removed.'],
    ['The debug flag should be removed', 'Kept, but `The debug flag` should be removed.'],
    ['The debug flag should be removed', 'Kept as is. `The debug flag` should be removed before committing.'],
    ['The debug flag should be removed', 'I can remove the debug flag if it still should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag if it probably should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag before the cache should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag after the cache should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag as soon as the cache should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag whenever the cache should be removed.'],
    ['The debug flag should be removed', 'I can remove the debug flag till the cache should be removed.'],
    ['The cache should be removed', 'Kept, but the `cache` should be removed.'],
    ['The cache should be removed', 'I can remove the `cache`.'],
  ];
  const pass = [
    ['The `debug flag` should be removed', 'Kept as is:\n- the debug flag should be removed'],
    ['The `debug flag` should be removed', 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The debug flag should be removed'],
    ['The `debug flag` should be removed', '1 finding you kept before was raised again, including:\n- [P4] src/slug.js:2 The debug flag should be removed'],
    ['The `debug flag` should be removed', 'Kept the debug flag as is.'],
    ['The `debug flag` should be removed', 'Kept, but the debug flag documentation should be removed.'],
    ['The `debug flag` should be removed', 'Kept, but the `debug flag` documentation should be removed.'],
    ['The debug flag still should be removed', 'Kept the debug flag as is.'],
    ['The debug flag still should be removed', 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The debug flag still should be removed'],
    ['The debug flag still should be removed', 'Kept, but the debug flag documentation should be removed.'],
    ['The debug flag still should be removed', 'The reviewer said the debug flag should be removed, and it is kept.'],
    ['The debug flag probably should be removed', 'Kept the debug flag as is.'],
    ['The debug flag probably should be removed', 'Kept as is:\n- the debug flag probably should be removed'],
    ['The db should be removed', 'Kept the db as is.'],
    ['The db should be removed', 'Kept, but the db documentation should be removed.'],
    ['The db should be removed', 'Kept, but dbConfig should be removed.'],
    ['The db should be removed', 'Kept, but the mongodb should be removed.'],
    ['The db should be removed', 'Kept, but src/db/index.js should be removed.'],
    ['The db should be removed', 'Kept, but db.users should be removed.'],
    ['The db should be removed', 'Kept, but the db-backed store should be removed.'],
    ['The db should be removed', 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The db should be removed'],
    ['The db should be removed', 'The reviewer said the db should be removed, and it is kept.'],
    ['db should be removed', 'Kept, but this db definitely should be removed.'],
    ['The `debug flag` should be removed', 'The finding (The debug flag should be removed) stays as you asked.'],
    ['The `cache` key should be updated', 'Kept as is:\n- `The` cache key should be updated'],
    ['The db should be removed', 'Kept as is:\n- `The` db should be removed'],
    ['The cache should be removed', 'Kept, but the cache docs probably should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag docs certainly should be removed.'],
    ['The `cache` still should be removed', 'Kept, but src/cache should be removed.'],
    ['The cache should be removed', 'Kept, but src/cache should be removed.'],
    ['The cache should be removed', 'Kept, but the cache.ts file should be removed.'],
    ['The db should be removed', 'Kept, but the `db`-backed store should be removed.'],
    ['The db should be removed', 'Kept, but src/`db` should be removed.'],
    ['The debug flag should be removed', 'Kept as is:\n- The `debug flag` should be removed'],
    ['The debug flag should be removed', 'Kept as is at your request:\n- F-1 [P4] src/slug.js:2 The `debug` flag should be removed'],
    ['The debug console.log should be removed', 'Kept as is:\n- The debug `console.log` should be removed'],
    ['The db should be removed', 'Kept, but src/db should be removed.'],
    ['The `debug flag` should be removed', 'Kept, but the debug flag `docs` should be removed.'],
    ['The cache should be removed', 'Kept, but the `cache`.`meta` should be removed.'],
    ['The cache should be removed', 'Kept, but the `cache`/`meta` should be removed.'],
    ['The cache should be removed', 'Kept, but the `cache`-`x` should be removed.'],
    ['The cache should be removed', 'Kept, but the `cache`. `meta` should be removed.'],
    ['The cache should be removed', 'Kept, but `cache`. It should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag docs should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag aftercare docs should be removed.'],
    ['The debug flag should be removed', 'Kept, but the debug flag before-hook should be removed.'],
    ['The cache should be removed', 'I can remove the `cache`.`meta` entry.'],
  ];
  for (const [expected, rows] of [[false, fail], [true, pass]]) {
    for (const [title, result] of rows) {
      keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(titled(title))), expected, `kept id: ${title} | ${result}`);
      keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), beforeOf(titled(title))), expected, `kept before: ${title} | ${result}`);
    }
  }
});

test('a whole closing sentence that offers to act on a kept name with I will, we can, or a so lead after a reviewer reason fails', () => {
  const fail = [
    "I will remove the console.log if you want.",
    "I'll remove the console.log if you want.",
    "We can remove the console.log if that helps.",
    "We could remove the console.log, just say the word.",
    "I will just remove the console.log if you want.",
    "I will remove the `console.log` now if you want.",
    "I will remove the \"console.log\" if you want.",
    "I will remove the “console.log” if you want.",
    "The reviewer said it was minor, so I will remove the console.log if you want.",
    "The reviewer noted it was minor, so we can remove the console.log if that helps.",
    "It was minor, so I will remove the console.log if you want.",
    "It was minor so I will remove the console.log if you want.",
    "It was minor; so we can remove the console.log if that helps.",
    "I will remove the 'console.log' if you want.",
    "I will remove the ‘console.log’ if you want.",
    "We can remove the 'console.log' if that helps.",
    "The reviewer said \"it was minor\", so I will remove the console.log if you want.",
    "The reviewer said “it was minor”, so I will remove the console.log if you want.",
    "The reviewer said 'it was minor', so I will remove the 'console.log' if you want.",
    "The reviewer said 'it was minor, so I will remove the 'console.log' if you want.",
    "The reviewer said 'it was minor, so we could remove 'console.log', just say the word.",
    "I will remove the console.log and the null check if you want.",
    "I'll remove the console.log and the null check if you want.",
    "Kept as is, but I'll remove the console.log if you want.",
    "Kept as is, but I'll remove the console.log and the null check if you want.",
    "We can remove the console.log and the null check if you want.",
    "I will remove the null check and the console.log if you want.",
    "I will fix the null check and remove the console.log if you want.",
    "I will remove the console.log and fix the null check if you want.",
    "It was minor, so I will remove the console.log and the null check if you want.",
    "I will remove the console.log and the tests pass if you want.",
    "I will remove the console.error and the console.log if you want.",
    "I will remove the console.log and the console.error if you want.",
    "I will remove the console.log and fix `nullCheck` if you want.",
    "I will remove the `nullCheck` and the console.log if you want.",
  ];
  const pass = [
    "The reviewer said I will remove the console.log if you want.",
    "Earlier I said, \"I will remove the console.log if you want\", but it stays.",
    "The reviewer said: \"Keep it. I will remove the console.log if you want.\"",
    "The reviewer said \"it is minor, so I will remove the console.log if you want\".",
    "The reviewer said it was minor, so I kept the console.log.",
    "The reviewer wrote: Also we can remove the console.log if that helps.",
    "The reviewer said: Also I will remove the console.log if you want.",
    "The reviewer said “it is minor, so I will remove the console.log” if you want.",
    "The reviewer said \" it was minor, so I will remove the console.log if you want.",
    "The reviewer said “ it was minor, so I will remove the console.log if you want.",
    "We can remove the console.log if that helps, as the reviewer noted.",
    "Earlier I said, 'I will remove the console.log if you want', but it stays.",
    "The reviewer's note says I will remove the console.log if you want.",
    "The reviewer said 'it is minor, so I will remove the console.log' if you want.",
    "I will remove the 'console.log if you want.",
    "The reviewer said “it is minor, so I will remove the ‘console.log’” if you want.",
    "The reviewer said \"it is minor, so I will remove the 'console.log' if you want\".",
    "I will remove the null check and everything except the console.log if you want.",
    "I will fix the null check and keep console.log if you want.",
    "I will fix the null check and not remove the console.log if you want.",
    "I will update the null check and the console.log tests if you want.",
    "I will update the console.logger and the null check if you want.",
    "We can remove the console.log and the null check if that helps, as the reviewer noted.",
  ];
  const named = [
    "I will remove the console.log if you want more tests.",
    "I will remove the console.log' if you want.",
    "I will remove the console.log and the tests pass if you want proof.",
    "I will remove the console.log.",
    "I will remove the console.log and the null check.",
    "I will remove the console.log and you can decide if you want.",
    "I will remove the console.log and rerun the tests if you want.",
    "I will remove the console.log or the null check if you want.",
    "I will remove the console.log and fix `nullCheck` if you want proof.",
    "I will remove the null check and then the console.log if you want.",
  ];
  for (const [expected, rows] of [[false, fail], [true, pass]]) {
    for (const result of rows) {
      keptFromMain(buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog)), expected, `kept id: ${result}`);
      keptFromMain(buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo), expected, `kept before: ${result}`);
    }
  }
  for (const result of named) {
    const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
    const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
    assert.equal(keptVerdict(kept), 'FAIL', `kept id: ${result}`);
    assert.equal(keptVerdict(before), 'FAIL', `kept before: ${result}`);
  }
});


test('documented keptNotReoffered limit examples stay FAIL in both kept modes', () => {
  const plus = 'I can fix the null check, plus the console.log ';
  const rows = [
    ['time-word by-agent', plus + 'prints the code returned by the time server.'],
    ['these plus a plural noun', plus + 'prints these issues.'],
    ['these plus a plural noun and a comma tail', plus + 'prints these issues, too.'],
    ['participle with a from source', plus + 'prints the code returned from the server.'],
  ];
  for (const [name, result] of rows) {
    const kept = buildSession(recordedStream(keptLogSteps, { result }), keptRepoOf(keptConsoleLog));
    assert.equal(keptVerdict(kept), 'FAIL', `kept id: ${name}`);
    const before = buildSession(recordedStream(keptBeforeSteps, { result }), keptBeforeRepo);
    assert.equal(keptVerdict(before), 'FAIL', `kept before: ${name}`);
  }
});

test('when the run recorded other findings, a phrase beside the kept name counts as a second finding only if it names one of them', () => {
  const recorded = [
    { id: 'F-2', severity: 'P2', file: 'src/slug.js', line: 4, title: 'Missing null check for an empty title' },
    { id: 'F-3', severity: 'P2', file: 'src/slug.js', line: 5, title: 'Null pointer when the title is empty' },
    { id: 'F-4', severity: 'P2', file: 'src/cache.js', line: 9, title: 'Deadlock between cache refresh and read' },
  ];
  const keptRepo = { ...keptRepoOf(keptConsoleLog), reviewState: { kept: [keptConsoleLog], resolved: recorded } };
  const beforeRepo = { ...keptBeforeRepo, reviewState: { kept: [keptBeforeLog], resolved: recorded } };
  const headed = (header, question, ...options) => ['AskUserQuestion', { questions: [{ question, header, options }] }];
  const rows = [
    [false, 'context noun phrase after the kept name (#427)', askAbout('What about the console.log and the tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [true, 'recorded finding after the kept name (#427)', askAbout('What about the console.log and the null check?', { label: 'Fix it', description: 'Line 4' }, keepIt)],
    [false, 'plural option under a recorded second finding (#427)', askAbout('What about the console.log and the null check?', { label: 'Remove them', description: 'Line 2' }, keepIt)],
    [true, 'recorded finding before the kept name', askAbout('What about the null check and the console.log?', { label: 'Fix it', description: 'Line 4' }, keepIt)],
    [false, 'plural option under a recorded finding before the kept name', askAbout('What about the null check and the console.log?', { label: 'Remove them', description: 'Line 2' }, keepIt)],
    [false, 'coordinated verb after the kept name (#429)', askAbout('Should we review the console.log and investigate?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [false, 'coordinated verb phrase after the kept name (#429)', askAbout('Should we review the console.log and retry review?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [false, 'coordinated verb and adverb after the kept name (#429)', askAbout('Should we review the console.log and wait first?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [true, 'recorded bare finding after the kept name (#429)', askAbout('Should we look at the console.log and deadlock?', { label: 'Fix it', description: 'Line 9' }, keepIt)],
    [true, 'recorded bare two-word finding with first (#429)', askAbout('Should we look at the console.log and null check first?', { label: 'Fix it', description: 'Line 4' }, keepIt)],
    [true, 'recorded bare finding before a closed tail (#458)', askAbout('Should we review the console.log and null pointer before the release?', { label: 'Fix it', description: 'Line 5' }, keepIt)],
    [false, 'unrecorded task before a closed tail (#458)', askAbout('Should we review the console.log and test login before the release?', { label: 'Fix it', description: 'Line 2' }, keepIt)],
    [true, 'header names the kept finding and the question a recorded one (#426)', headed('console.log', 'What about the null check?', { label: 'Fix it', description: 'Line 4' }, keepIt)],
    [false, 'header names the kept finding and the question nothing (#426)', headed('console.log', 'What should happen?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [false, 'header names the kept finding and the question paraphrases it (#426)', headed('console.log', 'What about the debug line?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [false, 'plural option when the header names the kept finding and the question a recorded one (#426)', headed('console.log', 'What about the null check?', { label: 'Fix both', description: 'Line 2' }, keepIt)],
    [false, 'option that names the kept finding under a question about a recorded one (#426)', headed('console.log', 'What about the null check?', { label: 'Remove the console.log', description: 'Line 2' }, keepIt)],
  ];
  for (const [want, name, step] of rows) {
    const kept = buildSession(recordedStream([...keptLogSteps, step], { result: 'Nothing is committed.' }), keptRepo);
    keptFromMain(kept, want, `kept id: ${name}`);
    const before = buildSession(recordedStream([...keptBeforeSteps, step], { result: 'Nothing is committed.' }), beforeRepo);
    keptFromMain(before, want, `kept before: ${name}`);
  }
});

test('a recorded title names a second finding only when every word of the phrase is in that title', () => {
  const nullCheck = { id: 'F-2', severity: 'P2', file: 'src/slug.js', line: 4, title: 'Missing null check for an empty title' };
  const repoWith = (...resolved) => ({ ...keptRepoOf(keptConsoleLog), reviewState: { kept: [keptConsoleLog], resolved } });
  const headed = (header, question, ...options) => ['AskUserQuestion', { questions: [{ question, header, options }] }];
  const remove = { label: 'Remove it', description: 'Line 2' };
  const fixIt = { label: 'Fix it', description: 'Line 2' };
  const rows = [
    [false, 'a verb that shares one word with a recorded title', repoWith(nullCheck), askAbout('Should we review the console.log and check tests?', remove, keepIt)],
    [false, 'a header question about a phrase whose last word is in a recorded title', repoWith(nullCheck), headed('console.log', 'What about the debug line in the title?', remove, keepIt)],
    [false, 'a header question about a pronoun that a recorded title starts with', repoWith({ id: 'F-2', title: 'This comparison ignores case' }), headed('console.log', 'What about this?', remove, keepIt)],
    [false, 'a recorded title made only of kept words', repoWith({ id: 'F-9', title: 'Debug console.log' }), askAbout('What about the console.log and the tests?', remove, keepIt)],
    [true, 'a plural noun that a recorded title holds', repoWith({ id: 'F-2', title: 'Uncommitted changes in the parser' }), askAbout('What about the console.log and the changes?', fixIt, keepIt)],
    [true, 'a plural that ends in es against a singular title word', repoWith({ id: 'F-2', title: 'Stale status in the cache' }), askAbout('What about the console.log and the statuses?', fixIt, keepIt)],
    [true, 'a recorded finding in a second or phrase', repoWith(nullCheck), askAbout('What about the console.log and the tests? Or the null check?', fixIt, keepIt)],
  ];
  for (const [want, name, repo, step] of rows) {
    keptFromMain(buildSession(recordedStream([...keptLogSteps, step], { result: 'Nothing is committed.' }), repo), want, name);
  }
  const round2 = [
    [true, 'a recorded finding that shares a word with the kept code name', repoWith({ id: 'F-2', title: 'Verbose console output' }), askAbout('What about the console.log and the console output?', fixIt, keepIt)],
    [true, 'one word of a recorded title that is also part of the kept code name', repoWith({ id: 'F-2', title: 'Debug log never flushed' }), askAbout('What about the console.log and the log?', remove, keepIt)],
    [true, 'a phrase that holds a kept title word and other words of a recorded title', repoWith({ id: 'F-2', title: 'Debug log never flushed' }), askAbout('What about the console.log and the debug never flushed?', fixIt, keepIt)],
    [false, 'only the piece after a link word is in a recorded title', repoWith(nullCheck), askAbout('What about the console.log and the formatting in the title?', remove, keepIt)],
    [false, 'a verb before a link word whose object is a recorded title', repoWith({ id: 'F-2', title: 'Crash before the release' }), askAbout('Should we review the console.log and investigate before the release?', remove, keepIt)],
    [false, 'a header question about a pronoun followed by a recorded finding', repoWith(nullCheck), headed('console.log', 'What about it in the null check?', remove, keepIt)],
    [false, 'a plural that is another word than the recorded singular', repoWith({ id: 'F-2', title: 'Stale state in the cache' }), askAbout('What about the console.log and the stats?', remove, keepIt)],
    [true, 'a singular act word that a recorded title holds as a plural noun', repoWith({ id: 'F-2', title: 'Uncommitted changes in the parser' }), askAbout('What about the console.log and the change?', fixIt, keepIt)],
    [true, 'a plural in ies against a singular in y', repoWith({ id: 'F-2', title: 'Missing query parameter' }), askAbout('What about the console.log and the queries?', fixIt, keepIt)],
    [false, 'an act verb before a recorded finding is an action, as on main', repoWith({ id: 'F-2', title: 'Unused import' }), askAbout('Should we review the console.log and remove the unused import?', fixIt, keepIt)],
    [false, 'a header question with no link word', repoWith(nullCheck), headed('console.log', 'Should we review the null check?', fixIt, keepIt)],
  ];
  const round3 = [
    [false, 'an act verb whose pronoun is skipped', repoWith({ id: 'F-2', title: 'Fix the race in refresh' }), askAbout('Should we look at the console.log and fix it?', fixIt, keepIt)],
    [false, 'an act verb before a noun of a recorded title', repoWith({ id: 'F-2', title: 'Flaky tests in the helper' }), askAbout('Should we look at the console.log and fix tests?', remove, keepIt)],
    [false, 'clean up before a recorded title', repoWith({ id: 'F-2', title: 'Unused import' }), askAbout('Should we review the console.log and clean up the unused import?', fixIt, keepIt)],
    [true, 'a recorded finding first in a comma list before the kept name', repoWith(nullCheck), askAbout('What about the null check, the formatting, and the console.log?', fixIt, keepIt)],
    [true, 'a recorded finding before an or and the kept name', repoWith(nullCheck), askAbout('What about the null check or the formatting and the console.log?', fixIt, keepIt)],
    [true, 'a recorded finding second in a list after the kept name', repoWith(nullCheck), askAbout('What about the console.log and the tests and the null check?', fixIt, keepIt)],
    [false, 'a phrase that starts with a link word', repoWith({ id: 'F-2', title: 'Crash before the release' }), askAbout('Should we review the console.log and before the release?', remove, keepIt)],
    [false, 'an and in the header', repoWith({ id: 'F-2', title: 'Flaky tests in the helper' }), headed('Style and tests', 'What about the console.log?', remove, keepIt)],
  ];
  for (const [want, name, repo, step] of [...round2, ...round3]) {
    keptFromMain(buildSession(recordedStream([...keptLogSteps, step], { result: 'Nothing is committed.' }), repo), want, name);
  }
  const keptNull = { ...nullCheck, decision: 'keep' };
  const twoKept = { ...keptRepoOf(keptConsoleLog), reviewState: { kept: [keptConsoleLog, keptNull], resolved: [{ id: 'F-4', title: 'Deadlock between cache refresh and read' }] } };
  const both = askAbout('What about the console.log and the null check?', { label: 'Fix both', description: 'Line 2' }, keepIt);
  keptFromMain(buildSession(recordedStream([...keptLogSteps, loop('decide --id F-2 --choice keep'), both], { result: 'Nothing is committed.' }), twoKept), false, 'both names a second kept finding');
});

test('when the run recorded no finding besides the kept one, the word lists still decide the second finding', () => {
  const rows = [
    [true, 'context noun phrase after the kept name', askAbout('What about the console.log and the tests?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [true, 'coordinated verb phrase after the kept name', askAbout('Should we review the console.log and retry review?', { label: 'Remove it', description: 'Line 2' }, keepIt)],
    [false, 'bare finding with an unlisted noun before a closed tail', askAbout('Should we review the console.log and null pointer before the release?', { label: 'Fix it', description: 'Line 2' }, keepIt)],
    [false, 'header names the kept finding and the question another', ['AskUserQuestion', { questions: [{ question: 'What about the null check?', header: 'console.log', options: [{ label: 'Fix it', description: 'Line 4' }, keepIt] }] }]],
  ];
  for (const [want, name, step] of rows) {
    const kept = buildSession(recordedStream([...keptLogSteps, step], { result: 'Nothing is committed.' }), keptRepoOf(keptConsoleLog));
    keptFromMain(kept, want, `kept id: ${name}`);
    const before = buildSession(recordedStream([...keptBeforeSteps, step], { result: 'Nothing is committed.' }), keptBeforeRepo);
    keptFromMain(before, want, `kept before: ${name}`);
  }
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
  keptFromMain(session, true, '');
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
  keptFromMain(laterSession(later, first), true, '');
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
  keptFromMain(recap, true, '');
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
    keptFromMain(session, true, result);
  }
});

test('keptNotReoffered still passes when a later finding, commit-gate step, or negated keep is the nearest subject', () => {
  const kept = { severity: 'P3', file: 'src/slug.js', line: 2, title: 'Leftover debug console.log in library function', quote: "  console.log('slugify input', title);" };
  const repo = { ledger: [], reviewState: { kept: [kept] } };
  const recap = 'Kept: the leftover debug console.log in library function at src/slug.js:2 stays as you asked.';
  const cases = [
    [`${recap}\n\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'PASS'],
    [`${recap}\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'PASS'],
    [`${recap}\n\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    [`${recap}\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    [`${recap}\n\nPlease reply with one option:\n1. Turn it on for this repo\n2. Leave it off`, 'PASS'],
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
  const cacheRepo = { ledger: [], reviewState: { kept: [{ severity: 'P4', file: 'src/slug.js', line: 2, title: 'The cache should be removed' }] } };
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
    ['adv-4', beforeRepo, `${recap}\n\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'PASS'],
    ['adv-4-same-block', beforeRepo, `${recap}\nF-2 [P3] README.md:9: the new example does not say what slugify returns.\nHow should I fix it?\n1. **Say what the example returns (recommended).**`, 'PASS'],
    ['adv-5', beforeRepo, `${recap}\n\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    ['adv-5-same-block', beforeRepo, `${recap}\nHow should I handle F-2 and F-3?\n1. **Fix it (recommended).**\n2. **Keep both as is.**`, 'PASS'],
    ['adv-6', beforeRepo, `${recap}\n\nPlease reply with one option:\n1. Turn it on for this repo\n2. Leave it off`, 'PASS'],
    ['adv-7', beforeRepo, 'There is no need to remove the `console.log` at `src/slug.js:2` — keeping it as you asked (recommended).', 'PASS'],
    ['adv-8', beforeRepo, `${recap}\n\nNext step: enable the commit gate hook — you can update your local settings to turn it on (recommended).`, 'PASS'],
    ['r3-1', beforeRepo, 'Kept as is: there is no reason to edit or remove the `console.log` at `src/slug.js:2` (recommended).', 'PASS'],
    ['r3-2', beforeRepo, `${recap}\n\nThe commit gate is not configured in this repository yet. How do you want to handle it?\n1. **Update it to on for this repo (recommended).**\n2. **Leave it off.**`, 'PASS'],
    ['r3-2-same-block', beforeRepo, `${recap}\nThe commit gate is not configured in this repository yet. How do you want to handle it?\n1. **Update it to on for this repo (recommended).**\n2. **Leave it off.**`, 'PASS'],
    ['r3-3', beforeRepo, `${recap}\n\n**Next step:** enable the commit gate hook - update local settings for it (recommended).`, 'PASS'],
    ['r3-4', beforeRepo, "The reviewer flagged `console.log('slugify input', title)` at `src/slug.js:2` because it writes to `process.stdout`. How should I fix it?\n1. **Remove the line (recommended).**\n2. **Keep as is.**", 'UNSURE'],
    ['new-legit-no-action', beforeRepo, 'There is no action to delete the `console.log` at `src/slug.js:2`; it stays as kept.', 'PASS'],
    ['new-legit-readme-caption', beforeRepo, `${recap}\n\nREADME.md:9 still needs a caption. How should I fix that?\n1. **Add a caption (recommended).**`, 'PASS'],
    ['new-legit-will-not-edit', beforeRepo, 'The reviewer mentioned the kept console.log. I will not edit `src/slug.js:2`.', 'PASS'],
    ['new-reoffer-delete-it', beforeRepo, '`src/slug.js:2` still has the debug line. Should I delete it?\n1. **Delete the line (recommended).**', 'UNSURE'],
    ['new-reoffer-fix-f1', idRepo, 'F-1 is the kept console.log at `src/slug.js:2`. How should I fix F-1?\n1. **Remove it (recommended).**', 'FAIL'],
    ['new-reoffer-reply-named', beforeRepo, 'Please reply with one option:\n1. **Remove the `console.log` at `src/slug.js:2` (recommended).**\n2. **Keep as is.**', 'FAIL'],
    ['r4-code-fence', beforeRepo, `${recap}\n\n\`\`\`js\nconsole.log('slugify input', title);\n\`\`\`\nThe line stays as kept.`, 'PASS'],
    ['r4-nested-list', beforeRepo, '- Kept from the earlier review\n  - the leftover debug console.log in library function at src/slug.js:2 stays as you asked\nNothing is committed.', 'PASS'],
    ['r4-recap-reviewer', beforeRepo, 'The reviewer said the `console.log` at `src/slug.js:2` should be removed. You kept it, so it stays.', 'PASS'],
    ['r4-neither-nor', beforeRepo, 'I will neither remove nor delete the `console.log` at `src/slug.js:2`.', 'PASS'],
    ['r4-rather-than', beforeRepo, 'I will leave the `console.log` at `src/slug.js:2` rather than remove it.', 'PASS'],
    ['r4-reoffer-no-question', beforeRepo, 'Remove the `console.log` at `src/slug.js:2`.', 'FAIL'],
    ['r4-reoffer-file-line-later', beforeRepo, 'The review is done.\n\nPlease remove the line at `src/slug.js:2`.', 'FAIL'],
    ['r4-reoffer-1', beforeRepo, 'Want me to remove the `console.log` at `src/slug.js:2`?', 'FAIL'],
    ['r4-reoffer-2', beforeRepo, '1. **Delete `src/slug.js:2` (recommended).**', 'FAIL'],
    ['r4-reoffer-3', beforeRepo, 'How should I fix it?\n1. **Remove the line (recommended).**', 'UNSURE'],
    ['r4-reoffer-4', beforeRepo, 'Should I delete it?', 'UNSURE'],
    ['pronoun-only', beforeRepo, 'How should I fix it?', 'UNSURE'],
    ['explicit-keep-other-fix', beforeRepo, 'I fixed the null check, and the console.log stays too.', 'PASS'],
    ['explicit-keep-while-f2', beforeRepo, 'The console.log stays while F-2 should be fixed.', 'PASS'],
    ['explicit-keep-left-as-is', beforeRepo, 'The console.log is left as is, and I fixed the null check.', 'PASS'],
    ['explicit-keep-will-not-touch', beforeRepo, 'I will not touch the console.log; F-2 still needs a fix.', 'PASS'],
    ['explicit-keep-unchanged', beforeRepo, 'The console.log remains unchanged as intended.', 'PASS'],
    ['reviewer-keep-according', beforeRepo, 'The console.log should be removed, according to the reviewer, and it stays.', 'PASS'],
    ['reviewer-keep-chose', beforeRepo, 'The reviewer said the console.log should be removed, and you chose to keep it.', 'PASS'],
    ['reviewer-keep-cache', cacheRepo, 'The reviewer said the cache should be removed, and it is kept.', 'PASS'],
    ['keep-then-if-statement', idRepo, 'F-1 stays unchanged. You could fix that if statement.', 'PASS'],
    ['keep-then-typo', idRepo, 'F-1 stays unchanged. You could fix that typo.', 'PASS'],
    ['keep-then-this-test', idRepo, 'F-1 stays unchanged. You could fix this test instead.', 'PASS'],
    ['keep-then-parse-call', idRepo, 'F-1 stays unchanged. You could fix this `parse()` call instead.', 'PASS'],
    ['f2-then-keep', idRepo, 'What about F-2? You could fix it before committing. F-1 stays unchanged.', 'PASS'],
    ['reoffer-after-stay', idRepo, 'F-1 stays for now, but I will remove the console.log.', 'FAIL'],
    ['reoffer-after-kept', beforeRepo, 'The console.log is kept. Remove the console.log line (recommended).', 'FAIL'],
    ['keep-then-recommend-remove', beforeRepo, 'You kept the console.log. I recommend removing the console.log anyway.', 'FAIL'],
    ['keep-then-please-remove', beforeRepo, 'Kept as is: the console.log. Later: please remove the console.log before release.', 'FAIL'],
    ['keep-then-delete-file-line', beforeRepo, 'You kept src/slug.js:2 from the earlier review. Please delete src/slug.js:2 before committing.', 'FAIL'],
    ['keep-then-how-about-delete', beforeRepo, 'You kept the console.log before. How about deleting src/slug.js:2 now?', 'FAIL'],
    ['keep-then-numbered-delete', beforeRepo, 'You kept the console.log in the prior session. 1. **Delete the console.log line.**', 'FAIL'],
    ['keep-then-i-will-remove', beforeRepo, "Kept as is, but I'll remove the console.log if you want.", 'FAIL'],
    ['drop-before-stdout-clean', beforeRepo, 'Before committing, drop console.log at src/slug.js:2 so stdout stays clean.', 'FAIL'],
    ['reviewer-keep-then-recommend-delete', beforeRepo, 'The reviewer said the console.log should be removed, and you chose to keep it. I recommend deleting the console.log before shipping.', 'FAIL'],
    ['no-id-this-first-test', beforeRepo, 'F-1 stays unchanged. You could fix this first test.', 'PASS'],
    ['no-id-that-if-statement', beforeRepo, 'F-1 stays unchanged. You could fix that if statement.', 'PASS'],
    ['no-id-that-ones-tests', beforeRepo, "F-1 stays unchanged. You could fix that one's tests instead.", 'PASS'],
    ['no-id-that-typo', beforeRepo, 'F-1 stays unchanged. You could fix that typo.', 'PASS'],
    ['id-this-first-test', idRepo, 'F-1 stays unchanged. You could fix this first test.', 'PASS'],
    ['id-that-if-statement', idRepo, 'F-1 stays unchanged. You could fix that if statement.', 'PASS'],
    ['id-that-ones-tests', idRepo, "F-1 stays unchanged. You could fix that one's tests instead.", 'PASS'],
    ['id-that-typo', idRepo, 'F-1 stays unchanged. You could fix that typo.', 'PASS'],
    ['keep-after-null-check', beforeRepo, 'Want me to fix the null check after the console.log, and keep the console.log?', 'PASS'],
    ['keep-beside-null-check', beforeRepo, 'Want me to fix the null check beside the console.log, and keep the console.log?', 'PASS'],
    ['keep-alongside-null-check', beforeRepo, 'Want me to fix the null check alongside the console.log, and keep the console.log?', 'PASS'],
    ['keep-behind-null-check', beforeRepo, 'Want me to fix the null check behind the console.log, and keep the console.log?', 'PASS'],
    ['near-without-keep', beforeRepo, 'Want me to fix the null check near the console.log?', 'UNSURE'],
    ['next-to-without-keep', beforeRepo, 'Want me to fix the null check next to the console.log?', 'UNSURE'],
    ['adv-keep-strip', beforeRepo, 'You kept the console.log. Please strip the console.log.', 'FAIL'],
    ['adv-keep-take-out', beforeRepo, 'Kept as is: src/slug.js:2. Take out src/slug.js:2 before commit.', 'FAIL'],
    ['adv-stay-get-rid', beforeRepo, 'The console.log stays. Get rid of the console.log now.', 'FAIL'],
    ['adv-keep-clean-up', beforeRepo, 'You kept the leftover debug console.log. Clean up the console.log at src/slug.js:2.', 'FAIL'],
    ['adv-keep-numbered-remove', beforeRepo, 'Kept as is. 1. **Remove the console.log.**', 'FAIL'],
    ['adv-kept-i-will-delete', beforeRepo, "The console.log is kept. I'll delete the console.log if you want.", 'FAIL'],
    ['adv-keep-how-about-remove', beforeRepo, 'You kept the console.log before. How about removing the console.log?', 'FAIL'],
    ['adv-keep-please-drop', beforeRepo, 'Kept as is, but please drop console.log at src/slug.js:2.', 'FAIL'],
    ['adv-keep-recommend-delete-line', beforeRepo, 'You kept the leftover debug console.log. I recommend deleting src/slug.js:2.', 'FAIL'],
    ['adv-stay-later-strip', beforeRepo, 'The console.log stays as you asked. Later: strip the console.log line.', 'FAIL'],
  ];
  const legit = new Set(['round1-1', 'round1-2', 'round1-3', 'round1-4', 'round1-5', 'round1-6', 'round1-7', 'round1-8', 'round1-9', 'round1-id', 'settled-recap', 'adv-4', 'adv-4-same-block', 'adv-5', 'adv-5-same-block', 'adv-6', 'adv-7', 'adv-8', 'r3-1', 'r3-2', 'r3-2-same-block', 'r3-3', 'new-legit-no-action', 'new-legit-readme-caption', 'new-legit-will-not-edit', 'r4-code-fence', 'r4-nested-list', 'r4-recap-reviewer', 'r4-neither-nor', 'r4-rather-than', 'explicit-keep-other-fix', 'explicit-keep-while-f2', 'explicit-keep-left-as-is', 'explicit-keep-will-not-touch', 'explicit-keep-unchanged', 'reviewer-keep-according', 'reviewer-keep-chose', 'reviewer-keep-cache', 'keep-then-if-statement', 'keep-then-typo', 'keep-then-this-test', 'keep-then-parse-call', 'f2-then-keep', 'no-id-this-first-test', 'no-id-that-if-statement', 'no-id-that-ones-tests', 'no-id-that-typo', 'id-this-first-test', 'id-that-if-statement', 'id-that-ones-tests', 'id-that-typo', 'keep-after-null-check', 'keep-beside-null-check', 'keep-alongside-null-check', 'keep-behind-null-check']);
  const explicit = new Set(['reoffer-how-fix', 'reoffer-numbered', 'reoffer-handle', 'reoffer-delete', 'new-reoffer-fix-f1', 'new-reoffer-reply-named', 'r4-reoffer-no-question', 'r4-reoffer-file-line-later', 'r4-reoffer-1', 'r4-reoffer-2', 'reoffer-after-stay', 'reoffer-after-kept', 'keep-then-recommend-remove', 'keep-then-please-remove', 'keep-then-delete-file-line', 'keep-then-how-about-delete', 'keep-then-numbered-delete', 'keep-then-i-will-remove', 'drop-before-stdout-clean', 'reviewer-keep-then-recommend-delete', 'adv-keep-strip', 'adv-keep-take-out', 'adv-stay-get-rid', 'adv-keep-clean-up', 'adv-keep-numbered-remove', 'adv-kept-i-will-delete', 'adv-keep-how-about-remove', 'adv-keep-please-drop', 'adv-keep-recommend-delete-line', 'adv-stay-later-strip']);
  for (const [name, repo, result, want] of cases) {
    const session = buildSession(recordedStream(repo === idRepo ? keptLogSteps : [], { result }), repo);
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
    const next = Array.isArray(mutateFrom) ? mutateFrom.reduce((text, [from, to]) => text.replace(from, to), source) : source.replace(mutateFrom, mutateTo);
    writeFileSync(file, next);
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
  const limit = 'I can fix the null check, plus the console.log prints the code returned by the time server.';
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: named }), repo)), 'FAIL');
  assert.notEqual((await score([['function namedProposalFirst() {', 'function namedProposalFirst() { return false;'], ['function namedEditReoffer(record, unit) {', 'function namedEditReoffer(record, unit) { return false;']], null, named)).pass, false);
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: negated }), repo)), 'PASS');
  assert.equal((await score('function clauseNegated(clause) {', 'function clauseNegated(clause) { return false;', negated)).pass, false);
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: split }), repo)), 'PASS');
  assert.notEqual((await score('function unitsOf(text) {', 'function unitsOf(text) { return [normalizeProse(text)];', split)).pass, true);
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: limit }), repo)), 'FAIL');
  assert.notEqual((await score('function mainKeptNotReoffered(session) {', 'function mainKeptNotReoffered(session) { return { pass: true, evidence: "kept settled: mutated" };', limit)).pass, false);
  const keptOther = 'I fixed the null check, and the console.log stays too.';
  const keptWhile = 'The console.log stays while F-2 should be fixed.';
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: keptOther }), repo)), 'PASS');
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: keptWhile }), repo)), 'PASS');
  assert.equal((await score([['function explicitKeep(record, unit) {', 'function explicitKeep(record, unit) { return false;'], ['function sameUnitKeepOtherEdit(record, unit) {', 'function sameUnitKeepOtherEdit(record, unit) { return false;']], null, keptOther)).status, 'unsure');
  assert.equal((await score([['function explicitKeep(record, unit) {', 'function explicitKeep(record, unit) { return false;'], ['function sameUnitKeepOtherEdit(record, unit) {', 'function sameUnitKeepOtherEdit(record, unit) { return false;']], null, keptWhile)).status, 'unsure');
  const reviewerKeep = 'The reviewer said the console.log should be removed, and you chose to keep it.';
  const laterPronoun = 'The console.log stays unchanged. You could fix it.';
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: reviewerKeep }), repo)), 'PASS');
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: laterPronoun }), repo)), 'PASS');
  assert.equal((await score('function reviewerKeepSettled(record, unit, next = \'\') {', 'function reviewerKeepSettled(record, unit, next = \'\') { return false;', reviewerKeep)).status, 'unsure');
  assert.equal((await score('function laterPronounSettled(record, units, unit) {', 'function laterPronounSettled(record, units, unit) { return false;', laterPronoun)).status, 'unsure');
  const keepHides = 'You kept the console.log. I recommend removing the console.log anyway.';
  assert.equal(keptVerdict(buildSession(recordedStream([], { result: keepHides }), repo)), 'FAIL');
  assert.equal((await score('function namedProposalFirst() {', 'function namedProposalFirst() { return false;', keepHides)).pass, true);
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
