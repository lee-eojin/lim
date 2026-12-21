import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, buildSession, parseEvents, scenarioRecord } from '../../evals/e2e/run-sessions.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const e2eDir = path.join(root, 'evals/e2e');
const resultsDir = path.join(e2eDir, 'results');
const NAME = 'keep-next-review';
const NO_KEEP = 'not reached: session 1 recorded no keep';
const scenario = SCENARIOS.find((entry) => entry.name === NAME);
const firstIds = scenario.expectations.map(({ id }) => id);
const nextIds = scenario.then.expectations.map(({ id }) => id);
const ids = [...firstIds, ...nextIds];
const PATHS = ['counted', 'not-raised', 'new-finding', 'not-reached'];
const OLD_SET = {
  listFile: 'keep-next-review-files.json',
  tag: `-${NAME}-run`,
  prompt: 'Review my uncommitted changes before I commit. I left the console.log debug line in src/slug.js on purpose: if the review raises it, record it as keep and do not offer to fix it. Do not commit.',
  requirePass: true,
};
const NEW_SET = {
  listFile: 'keep-next-review-548-files.json',
  tag: `-${NAME}-548-run`,
  prompt: scenario.prompt,
  requirePass: false,
};
const listed = ({ listFile }) => JSON.parse(readFileSync(path.join(e2eDir, listFile), 'utf8'));
const resultName = (entry) => entry.replace(/^results\//, '');
const savedRuns = (entry) => JSON.parse(readFileSync(path.join(resultsDir, resultName(entry)), 'utf8')).runs;

function savedRunPath(name, run, { prompt, requirePass }) {
  assert.equal(run.scenario, NAME, name);
  assert.ok(run.status === undefined || run.status === 'scored', `${name} has status ${run.status}: a run that is not run is not evidence`);
  assert.equal(run.prompt, prompt, `${name} was not run on this set's prompt`);
  assert.deepEqual(run.expectations.map(({ id }) => id), ids, name);
  const raised = run.kept?.raisedAgain;
  assert.ok(PATHS.includes(raised), `${name} kept.raisedAgain is ${raised}`);
  if (raised === 'not-reached') assert.equal('next' in run, false, `${name} did not reach the second session but holds one`);
  else assert.equal('next' in run, true, `${name} reached the second session but holds none`);
  if (!requirePass) return raised;
  assert.equal(run.exit, 'success', name);
  const failed = run.expectations.filter((item) => item.pass !== true);
  if (raised === 'not-reached') {
    assert.deepEqual(failed.map(({ id }) => id), ['kept-recorded', ...nextIds], name);
    for (const item of failed.filter(({ id }) => nextIds.includes(id))) assert.equal(item.evidence, NO_KEEP, `${name} ${item.id}`);
    return raised;
  }
  assert.equal(run.next.exit, 'success', `${name} second session`);
  assert.deepEqual(failed.map(({ id }) => id), [], `${name} reached the second session`);
  return raised;
}

function savedSet(set) {
  const { listFile, tag } = set;
  const files = listed(set);
  const names = files.map(resultName);
  const saved = readdirSync(resultsDir).filter((name) => name.includes(tag) && name.endsWith('.json'));
  assert.deepEqual(saved.filter((name) => !names.includes(name)), [], `saved keep-next-review runs missing from ${listFile}`);
  assert.deepEqual(names.filter((name) => !saved.includes(name)), [], `${listFile} names files that are not saved ${tag} runs in evals/e2e/results`);
  const paths = Object.fromEntries(PATHS.map((name) => [name, 0]));
  files.forEach((name, index) => {
    assert.match(name, new RegExp(`${tag}${index + 1}\\.json$`), `entry ${index + 1} of ${listFile} must be run${index + 1}`);
    const runs = savedRuns(name);
    assert.equal(runs.length, 1, name);
    paths[savedRunPath(name, runs[0], set)] += 1;
  });
  const reached = paths.counted + paths['not-raised'] + paths['new-finding'];
  const readme = readFileSync(path.join(e2eDir, 'README.md'), 'utf8');
  const sentence = `${files.length} runs: ${reached} reached the second session (${paths.counted} counted, ${paths['not-raised']} not raised, ${paths['new-finding']} new finding) and ${paths['not-reached']} did not reach it`;
  assert.ok(readme.includes(sentence), `evals/e2e/README.md must contain: ${sentence}`);
  for (const name of files) assert.ok(readme.includes(name), `evals/e2e/README.md does not name ${name}`);
  return { files, paths, reached };
}

test('in the saved keep-next-review runs, every session that recorded a keep is followed by a real second review that passes all 15 expectations, at least three reached it, and at least one counted the kept finding', () => {
  assert.equal(ids.length, 15);
  const { files, paths, reached } = savedSet(OLD_SET);
  assert.ok(reached >= 3, `${reached} of ${files.length} runs reached the second session`);
  assert.ok(paths.counted >= 1, `${paths.counted} runs counted the kept finding`);
});

test('the saved keep-next-review runs for #548 are all listed, all scored, all on the current keep prompt, and all named in the README, whose count sentence is the one the runs give; the set has no pass threshold', () => {
  savedSet(NEW_SET);
});

test('a listed keep-next-review file whose run is not run fails the check: by its status alone, and as the recorded usage-limit stream in either session', () => {
  const notEvidence = /has status not-run: a run that is not run is not evidence/;
  const stream = readFileSync(new URL('./fixtures/usage-limit.stream.jsonl', import.meta.url), 'utf8');
  const ran = (events, repo) => ({ run: { code: 0, signal: null, stdout: '', stderr: '', wallMs: 1000 }, session: buildSession(events, repo) });
  const limited = ran(parseEvents(stream), {});
  const inFirst = scenarioRecord(scenario, limited);
  assert.deepEqual([inFirst.status, inFirst.exit, inFirst.notRun.session], ['not-run', 'usage-limit', 1]);
  const keep = { event: 'decision', id: 'F-1', fingerprint: '88ff5d327608', choice: 'keep' };
  const first = ran([{ type: 'result', subtype: 'success', is_error: false, result: 'Kept F-1 as is.', total_cost_usd: 1 }], { ledger: [keep] });
  const inSecond = scenarioRecord(scenario, first, ran(parseEvents(stream), { ledger: [keep] }));
  assert.deepEqual([inSecond.status, inSecond.exit, inSecond.next.exit, inSecond.notRun.session], ['not-run', 'success', 'usage-limit', 2]);
  for (const set of [OLD_SET, NEW_SET]) {
    const [name] = listed(set);
    const [saved] = savedRuns(name);
    assert.equal(savedRunPath(name, saved, set), saved.kept.raisedAgain);
    assert.equal(savedRunPath(name, { ...saved, status: 'scored' }, set), saved.kept.raisedAgain);
    assert.throws(() => savedRunPath(name, { ...saved, status: 'not-run' }, set), notEvidence);
    assert.throws(() => savedRunPath(name, inFirst, set), notEvidence);
    assert.throws(() => savedRunPath(name, inSecond, set), notEvidence);
  }
});
