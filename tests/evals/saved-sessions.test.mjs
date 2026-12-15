import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { SCENARIOS } from '../../evals/e2e/run-sessions.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const e2eDir = path.join(root, 'evals/e2e');
const NAME = 'keep-next-review';
const NO_KEEP = 'not reached: session 1 recorded no keep';
const scenario = SCENARIOS.find((entry) => entry.name === NAME);
const firstIds = scenario.expectations.map(({ id }) => id);
const nextIds = scenario.then.expectations.map(({ id }) => id);

test('in the saved keep-next-review runs, every session that recorded a keep is followed by a real second review that passes all 15 expectations, at least three reached it, and at least one counted the kept finding', () => {
  const files = JSON.parse(readFileSync(path.join(e2eDir, 'keep-next-review-files.json'), 'utf8'));
  const ids = [...firstIds, ...nextIds];
  assert.equal(ids.length, 15);
  const paths = { counted: 0, 'not-raised': 0, 'new-finding': 0, 'not-reached': 0 };
  files.forEach((name, index) => {
    assert.match(name, new RegExp(`-${NAME}-run${index + 1}\\.json$`), `entry ${index + 1} of the list must be run${index + 1}`);
    const { runs } = JSON.parse(readFileSync(path.join(e2eDir, 'results', name), 'utf8'));
    assert.equal(runs.length, 1, name);
    const [run] = runs;
    assert.equal(run.scenario, NAME, name);
    assert.equal(run.exit, 'success', name);
    assert.deepEqual(run.expectations.map(({ id }) => id), ids, name);
    const raised = run.kept?.raisedAgain;
    assert.ok(Object.hasOwn(paths, raised), `${name} kept.raisedAgain is ${raised}`);
    paths[raised] += 1;
    const failed = run.expectations.filter((item) => item.pass !== true);
    if (raised === 'not-reached') {
      assert.equal('next' in run, false, `${name} did not reach the second session but holds one`);
      assert.deepEqual(failed.map(({ id }) => id), ['kept-recorded', ...nextIds], name);
      for (const item of failed.filter(({ id }) => nextIds.includes(id))) assert.equal(item.evidence, NO_KEEP, `${name} ${item.id}`);
      return;
    }
    assert.equal(run.next?.exit, 'success', `${name} second session`);
    assert.deepEqual(failed.map(({ id }) => id), [], `${name} reached the second session`);
  });
  const saved = readdirSync(path.join(e2eDir, 'results')).filter((name) => name.includes(`-${NAME}-run`) && name.endsWith('.json'));
  assert.deepEqual(saved.filter((name) => !files.includes(name)), [], 'saved keep-next-review runs missing from keep-next-review-files.json');
  const reached = paths.counted + paths['not-raised'] + paths['new-finding'];
  assert.ok(reached >= 3, `${reached} of ${files.length} runs reached the second session`);
  assert.ok(paths.counted >= 1, `${paths.counted} runs counted the kept finding`);
  const readme = readFileSync(path.join(e2eDir, 'README.md'), 'utf8');
  const sentence = `${files.length} runs: ${reached} reached the second session (${paths.counted} counted, ${paths['not-raised']} not raised, ${paths['new-finding']} new finding) and ${paths['not-reached']} did not reach it`;
  assert.ok(readme.includes(sentence), `evals/e2e/README.md must contain: ${sentence}`);
  for (const name of files) assert.ok(readme.includes(name), `evals/e2e/README.md does not name ${name}`);
});
