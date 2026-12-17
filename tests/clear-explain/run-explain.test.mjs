import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  answerArgs, applyEdit, calibrate, compareJudgePasses, DEFECTS, degrade, joinSentences, loadVariants, moveAnswer, paragraphs, scoreAnswer, selectDefects, worseCopy, heldOutRequests, judgePrompt, opensWithProseParagraph, parseJudgeOutput, parseOptions, parseStream, redact, rejudge, rescore, selectQuestions,
  jsonWithoutForbiddenCharacters, skillVersion, summarize, summarizeTriggers, swapOrder, triggerArgs, triggerRecord, triggerRequests, unblind,
} from '../../evals/clear-explain/run-explain.mjs';

const questionsFile = fileURLToPath(new URL('../../evals/clear-explain/questions.json', import.meta.url));
const triggersFile = fileURLToPath(new URL('../../evals/clear-explain/triggers.json', import.meta.url));
const heldOutFile = fileURLToPath(new URL('../../evals/clear-explain/triggers-held-out.json', import.meta.url));
const MIDDLE_DOT = String.fromCharCode(0x00b7);
const EM_DASH = String.fromCharCode(0x2014);

test('the question set has at least 12 questions in English and Korean with unique ids', () => {
  const questions = JSON.parse(readFileSync(questionsFile, 'utf8'));
  assert.ok(questions.length >= 12);
  assert.equal(new Set(questions.map((question) => question.id)).size, questions.length);
  assert.ok(questions.some((question) => question.lang === 'en'));
  assert.ok(questions.some((question) => question.lang === 'ko'));
});

test('the trigger set has fixes and lookups and coding tasks in English and Korean that are not explanations', () => {
  const requests = JSON.parse(readFileSync(triggersFile, 'utf8'));
  const questions = JSON.parse(readFileSync(questionsFile, 'utf8'));
  assert.ok(requests.length >= 6);
  const ids = [...requests, ...questions].map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const lang of ['en', 'ko']) {
    const kinds = new Set(requests.filter((request) => request.lang === lang).map((request) => request.kind));
    for (const kind of ['fix', 'lookup', 'task']) assert.ok(kinds.has(kind), `${lang} has a ${kind} request`);
  }
});

test('an answer opens with the answer only when its first line is prose without a preamble', () => {
  assert.equal(opensWithProseParagraph('A closure is a function that keeps its outer variables.\n\n## More'), true);
  assert.equal(opensWithProseParagraph('**Short answer:** it runs twice because of Strict Mode.'), true);
  assert.equal(opensWithProseParagraph('\n## Closures\n\nA closure is...'), false);
  assert.equal(opensWithProseParagraph('- first point'), false);
  assert.equal(opensWithProseParagraph('| a | b |'), false);
  assert.equal(opensWithProseParagraph('```js\ncode\n```'), false);
  assert.equal(opensWithProseParagraph('Great question! A closure is...'), false);
  assert.equal(opensWithProseParagraph('좋은 질문이에요. 이벤트 루프는...'), false);
});

test('both arms run with no user settings and only the with arm loads the plugin', () => {
  const withArgs = answerArgs('What is X?', 'with', 'opus');
  const withoutArgs = answerArgs('What is X?', 'without', 'opus');
  for (const args of [withArgs, withoutArgs]) {
    assert.equal(args[args.indexOf('--setting-sources') + 1], '');
    assert.ok(args.includes('--strict-mcp-config'));
    assert.equal(args[args.indexOf('--model') + 1], 'opus');
  }
  assert.match(withArgs[withArgs.indexOf('--plugin-dir') + 1], /plugins[\\/]clear-explain$/);
  assert.ok(!withoutArgs.includes('--plugin-dir'));
});

test('a trigger run loads the plugin with the tools of a normal session and no user settings', () => {
  const args = triggerArgs('Fix this test.', 'opus', 6);
  assert.equal(args[args.indexOf('-p') + 1], 'Fix this test.');
  assert.ok(!args.includes('--tools'));
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
  assert.equal(args[args.indexOf('--max-turns') + 1], '6');
  assert.match(args[args.indexOf('--plugin-dir') + 1], /plugins[\\/]clear-explain$/);
});

test('the trigger summary counts how often the skill started for explanations and for other requests', () => {
  const run = (explain, started, extra = {}) => ({ explain, started, costUsd: 0.05, wallMs: 1000, ...extra });
  const summary = summarizeTriggers([run(true, true), run(true, true), run(true, false), run(false, false), run(false, true),
    run(false, false), run(false, false), run(false, true, { error: 'timeout' })]);
  assert.deepEqual(summary.explain, { prompts: 3, started: 2 });
  assert.deepEqual(summary.other, { prompts: 4, started: 1 });
  assert.equal(summary.trueTriggerRate, 0.67);
  assert.equal(summary.falseTriggerRate, 0.25);
  assert.equal(summary.errors, 1);
  assert.equal(summary.costUsd, 0.4);
  assert.equal(summarizeTriggers([]).falseTriggerRate, null);
});

test('a trigger run that hit the usage limit is an error, not a request that did not start the skill, and a max-turns stop is still counted', () => {
  const limitStream = readFileSync(new URL('../evals/fixtures/usage-limit.stream.jsonl', import.meta.url), 'utf8');
  const limitResult = JSON.parse(limitStream.trim().split('\n').at(-1));
  const error = "usage limit: You've hit your 5-hour limit · resets 8:50pm (Asia/Seoul)";
  const skillCall = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'clear-explain:clear-explain' } }] } });
  const run = (lines) => ({ stdout: lines.join('\n'), stderr: '', code: 0, wallMs: 5 });
  const question = { id: 'q1', lang: 'en', prompt: 'What is X?', explain: true };
  const other = { id: 'r1', lang: 'en', kind: 'fix', prompt: 'Fix X.', explain: false };

  const limited = triggerRecord(question, { stdout: limitStream, stderr: '', code: 1, wallMs: 237 });
  assert.deepEqual(limited, { id: 'q1', lang: 'en', kind: 'explain', explain: true, prompt: 'What is X?', skills: [], started: false, wallMs: 237, error });
  const otherLimited = triggerRecord(other, { stdout: limitStream, stderr: '', code: 1, wallMs: 237 });
  assert.deepEqual([otherLimited.kind, otherLimited.started, otherLimited.error], ['fix', false, error]);
  const afterSkill = triggerRecord(question, run([skillCall, JSON.stringify(limitResult)]));
  assert.deepEqual([afterSkill.started, afterSkill.error], [true, error]);
  const none = { prompts: 0, started: 0 };
  assert.deepEqual(summarizeTriggers([limited]), { explain: none, other: none, trueTriggerRate: null, falseTriggerRate: null, errors: 1, costUsd: 0, wallSeconds: 0 });
  const allLimited = summarizeTriggers([limited, otherLimited, afterSkill]);
  assert.deepEqual([allLimited.explain, allLimited.other, allLimited.falseTriggerRate, allLimited.errors], [none, none, null, 3]);

  const missing = triggerRecord(question, { stdout: '', stderr: 'Not logged in', code: 1, wallMs: 5 });
  assert.match(missing.error, /^claude exited with 1: Not logged in/);

  const stops = [
    ['a max-turns stop', { subtype: 'error_max_turns', is_error: true }],
    ['a max-turns stop without is_error', { subtype: 'error_max_turns', is_error: false }],
    ['status 429 with is_error false', { subtype: 'success', is_error: false, api_error_status: 429 }],
    ['the limit sentence as a normal answer', { subtype: 'success', is_error: false, result: limitResult.result }],
  ];
  for (const [name, fields] of stops) {
    const result = JSON.stringify({ type: 'result', total_cost_usd: 0.02, num_turns: 6, modelUsage: { 'claude-opus-5-5': { outputTokens: 40 } }, ...fields });
    const started = triggerRecord(question, run([skillCall, result]));
    assert.deepEqual(started, {
      id: 'q1', lang: 'en', kind: 'explain', explain: true, prompt: 'What is X?', skills: ['clear-explain:clear-explain'], started: true, wallMs: 5,
      stop: fields.subtype, turns: 6, model: 'claude-opus-5-5', costUsd: 0.02,
    }, name);
    const quiet = triggerRecord(other, run([result]));
    assert.deepEqual([quiet.error, quiet.started, quiet.stop], [undefined, false, fields.subtype], name);
    const summary = summarizeTriggers([started, quiet, limited, otherLimited]);
    assert.deepEqual([summary.explain, summary.other, summary.trueTriggerRate, summary.falseTriggerRate, summary.errors, summary.costUsd],
      [{ prompts: 1, started: 1 }, { prompts: 1, started: 0 }, 1, 0, 2, 0.04], name);
  }
});

test('the judge prompt hides the plugin name and keeps the order it is given', () => {
  assert.equal(redact('Using clear-explain and Clear-Explain.'), 'Using a guide and a guide.');
  const prompt = judgePrompt('Q?', 'first answer', 'second answer from clear-explain');
  assert.ok(prompt.indexOf('first answer') < prompt.indexOf('second answer'));
  assert.ok(!/clear-explain/i.test(prompt));
});

test('judge output is read from plain or fenced or surrounded JSON', () => {
  const verdict = { clearer: 'B', reason: 'r', answerFirst: { A: true, B: true }, factualError: { A: false, B: false } };
  assert.deepEqual(parseJudgeOutput(JSON.stringify(verdict)).verdict, verdict);
  assert.deepEqual(parseJudgeOutput(`\`\`\`json\n${JSON.stringify(verdict)}\n\`\`\``).verdict, verdict);
  assert.deepEqual(parseJudgeOutput(`Here: ${JSON.stringify(verdict)} done`).verdict, verdict);
  assert.ok(parseJudgeOutput('{"clearer": "C"}').error);
});

test('a verdict maps A and B back to the arms in the order the judge saw them', () => {
  const verdict = { clearer: 'A', reason: 'r', answerFirst: { A: true, B: false }, factualError: { A: false, B: true } };
  assert.deepEqual(unblind(verdict, ['without', 'with']), {
    winner: 'without', reason: 'r', answerFirst: { without: true, with: false }, factualError: { without: false, with: true },
  });
  assert.equal(unblind({ ...verdict, clearer: 'tie' }, ['with', 'without']).winner, 'tie');
});

test('the stream gives the result event and the skills invoked and the files read', () => {
  const stdout = [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: 'clear-explain:clear-explain' } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/x/references/korean-rules.md' } }] } },
    { type: 'result', result: 'answer', total_cost_usd: 0.01 },
  ].map((event) => JSON.stringify(event)).join('\n');
  const parsed = parseStream(`${stdout}\nnot json\n`);
  assert.equal(parsed.result.result, 'answer');
  assert.deepEqual(parsed.skills, ['clear-explain:clear-explain']);
  assert.deepEqual(parsed.reads, ['korean-rules.md']);
});

const answerEntry = (text, skills = []) => ({ answer: text, skills, costUsd: 0.1, tokens: { total: 10 }, wallMs: 1000, score: {} });

function item(id, lang, winner, order) {
  return {
    id,
    lang,
    answers: { with: answerEntry('A closure keeps outer variables.', ['clear-explain:clear-explain']), without: answerEntry('It simply works.') },
    judge: { order, winner, answerFirst: { with: true, without: false }, factualError: { with: false, without: false }, costUsd: 0.01, tokens: { total: 5 }, wallMs: 500 },
  };
}

test('the summary counts wins and scores and cost and how often the judge picked the second answer', () => {
  const results = rescore({ items: [
    item('one', 'en', 'with', ['without', 'with']),
    item('two', 'ko', 'without', ['with', 'without']),
    item('three', 'en', 'tie', ['with', 'without']),
  ] });
  const { summary } = results;
  assert.equal(summary.with.wins, 1);
  assert.equal(summary.without.wins, 1);
  assert.equal(summary.ties, 1);
  assert.equal(summary.with.skillInvoked, 3);
  assert.equal(summary.with.issuesPer1000, 0);
  assert.equal(summary.without.issuesPer1000, 62.5);
  assert.equal(summary.with.opensWithAnswer, 3);
  assert.equal(summary.with.judgeAnswerFirst, 3);
  assert.deepEqual(summary.position, { withShownSecond: 1, judgePickedSecond: 2, withWinsShownSecond: 1, withWinsShownFirst: 0 });
  assert.equal(summary.en.questions, 2);
  assert.equal(summary.costUsd.total, 0.63);
  assert.equal(summarize([]).questions, 0);
});

const savedResults = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../evals/clear-explain/results/${name}`, import.meta.url)), 'utf8'));

test('rescore refuses a saved trigger results file and names the mode that wrote it', () => {
  assert.throws(() => rescore(savedResults('2026-10-27-opus-triggers.json')), /written by --triggers/);
  assert.throws(() => rescore(savedResults('2026-10-27-opus-held-out-triggers.json')), /written by --held-out/);
});

test('rejudge keeps the stored judge unless --judge-model names another, and other modes still default to sonnet', () => {
  assert.equal(parseOptions(['--rejudge', 'old.json']).rejudgeModel, undefined);
  assert.equal(parseOptions(['--rejudge', 'old.json', '--judge-model', 'opus']).rejudgeModel, 'opus');
  assert.equal(parseOptions(['--rejudge', 'old.json']).values['judge-model'], 'sonnet');
  assert.equal(parseOptions([]).values['judge-model'], 'sonnet');
  assert.equal(parseOptions(['--judge-model', 'haiku']).values['judge-model'], 'haiku');
});

test('rejudge refuses a saved trigger results file before any judge call', async () => {
  const judgeRun = async () => { throw new Error('judge called'); };
  await assert.rejects(rejudge(savedResults('2026-10-27-opus-triggers.json'), { judgeModel: 'sonnet' }, judgeRun), /written by --triggers.*--rejudge takes/);
  await assert.rejects(rejudge(savedResults('2026-10-27-opus-held-out-triggers.json'), { judgeModel: 'sonnet' }, judgeRun), /written by --held-out.*--rejudge takes/);
});

test('the second judge pass shows every pair in the opposite order and keeps the first pass', async () => {
  const stored = { judgeModel: 'sonnet', items: [
    item('one', 'en', 'with', ['without', 'with']),
    item('two', 'ko', 'with', ['with', 'without']),
  ] };
  const firstPass = structuredClone(stored.items.map((entry) => entry.judge));
  const calls = [];
  const judgeRun = async (question, answers, options, order) => {
    calls.push({ id: question.id, order, judgeModel: options.judgeModel });
    return { order, winner: order[1], costUsd: 0.02, tokens: { total: 7 }, wallMs: 2000 };
  };
  const results = await rejudge(stored, { judgeModel: 'sonnet' }, judgeRun);
  assert.deepEqual(swapOrder(['with', 'without']), ['without', 'with']);
  assert.deepEqual(calls, [
    { id: 'one', order: ['with', 'without'], judgeModel: 'sonnet' },
    { id: 'two', order: ['without', 'with'], judgeModel: 'sonnet' },
  ]);
  assert.deepEqual(results.items.map((entry) => entry.judge), firstPass);
  assert.deepEqual(stored.items.map((entry) => entry.judgeSwapped), [undefined, undefined]);
  assert.equal(results.swappedJudge.judgeModel, 'sonnet');
  assert.deepEqual(results.swappedJudge.summary, {
    questions: 2, withWinsFirstPass: 2, withWinsSecondPass: 1, bothWith: 1, bothWithout: 0, bothTie: 0, split: 1,
    secondPassPickedSecond: 2, errors: 0, costUsd: 0.04, tokens: 14, wallSeconds: 4,
  });
});

test('the comparison counts both passes for the skill, both for the baseline, and the questions where order decided', () => {
  const pass = (first, second) => ({ judge: { winner: first, order: ['with', 'without'] }, judgeSwapped: { winner: second, order: ['without', 'with'] } });
  const summary = compareJudgePasses([pass('with', 'with'), pass('without', 'without'), pass('with', 'without'), pass('tie', 'with'), { judge: { winner: 'with' } }]);
  assert.equal(summary.questions, 4);
  assert.equal(summary.bothWith, 1);
  assert.equal(summary.bothWithout, 1);
  assert.equal(summary.split, 2);
});

test('saved results write the two characters as JSON escapes that read back as the same text', () => {
  const answer = `A ${MIDDLE_DOT} B ${EM_DASH} C`;
  const text = jsonWithoutForbiddenCharacters({ items: [{ answers: { with: { answer } } }] });
  assert.ok(!text.includes(MIDDLE_DOT));
  assert.ok(!text.includes(EM_DASH));
  assert.equal(JSON.parse(text).items[0].answers.with.answer, answer);
});

test('the held-out trigger set is new requests in English and Korean that are not in the tuning set', () => {
  const heldOut = JSON.parse(readFileSync(heldOutFile, 'utf8'));
  const tuning = [...JSON.parse(readFileSync(triggersFile, 'utf8')), ...JSON.parse(readFileSync(questionsFile, 'utf8'))];
  const others = heldOut.filter((entry) => entry.explain === false);
  const explanations = heldOut.filter((entry) => entry.explain === true);
  assert.equal(others.length + explanations.length, heldOut.length, 'every request says whether it asks for an explanation');
  assert.ok(others.length >= 8);
  assert.ok(explanations.length >= 6);
  for (const group of [others, explanations]) {
    for (const lang of ['en', 'ko']) assert.ok(group.some((entry) => entry.lang === lang), `${lang} in both groups`);
  }
  const tuningKinds = new Set(tuning.map((entry) => entry.kind));
  assert.ok(others.every((entry) => !tuningKinds.has(entry.kind)), 'other requests are of kinds the tuning set does not have');
  const ids = [...heldOut, ...tuning].map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length);
  const tuningTexts = new Set(tuning.map((entry) => entry.prompt ?? entry.question));
  assert.ok(heldOut.every((entry) => !tuningTexts.has(entry.prompt)));
});

test('a held-out run keeps the explain flag of each request and the tuning run marks only the questions', () => {
  assert.deepEqual(heldOutRequests([{ id: 'a', prompt: 'p', explain: true }, { id: 'b', prompt: 'q' }]).map((entry) => entry.explain), [true, false]);
  const tuning = triggerRequests([{ id: 'q1', lang: 'en', question: 'What is X?' }], [{ id: 'r1', lang: 'en', kind: 'fix', prompt: 'Fix X.', explain: true }]);
  assert.deepEqual(tuning.map((entry) => [entry.id, entry.prompt, entry.explain]), [['q1', 'What is X?', true], ['r1', 'Fix X.', false]]);
});

test('the skill version records the body hash without the frontmatter and the description separately', () => {
  const body = '\n# clear-explain\n\nWrite an explanation.\n';
  const first = skillVersion(`---\nname: clear-explain\ndescription: Old words.\n---\n${body}`);
  const second = skillVersion(`---\nname: clear-explain\ndescription: New words.\n---\n${body}`);
  assert.notEqual(first.sha256, second.sha256);
  assert.equal(first.bodySha256, second.bodySha256);
  assert.deepEqual([first.description, second.description], ['Old words.', 'New words.']);
  assert.notEqual(skillVersion(`---\nname: clear-explain\ndescription: Old words.\n---\n${body}More.\n`).bodySha256, first.bodySha256);
});

test('counts must be whole numbers above 0 and each mode refuses the flags it would ignore', () => {
  for (const args of [['-j', '0'], ['--rejudge', 'old.json', '-j', 'four'], ['--timeout', '0'], ['--triggers', '--max-turns', 'x']]) {
    assert.throws(() => parseOptions(args), /must be a whole number above 0/, args.join(' '));
  }
  assert.throws(() => parseOptions(['--rescore', 'old.json', '-j', '2']), /-j is not used by --rescore/);
  assert.throws(() => parseOptions(['--rejudge', 'old.json', '--model', 'opus']), /--model is not used by --rejudge/);
  assert.throws(() => parseOptions(['--held-out', 'held.json', '--question', 'en-cors']), /--question is not used by --held-out/);
  assert.throws(() => parseOptions(['--max-turns', '3']), /--max-turns is not used by a judged run/);
  assert.equal(parseOptions(['--triggers', '--question', 'en-cors', '--max-turns', '3']).mode, '--triggers');
  assert.equal(parseOptions(['--help', '-j', '0']).mode, 'help');
});

test('an unknown question id is refused instead of being dropped', () => {
  const questions = JSON.parse(readFileSync(questionsFile, 'utf8'));
  assert.deepEqual(selectQuestions(questions, ['en-cors']).map((question) => question.id), ['en-cors']);
  assert.equal(selectQuestions(questions, undefined).length, questions.length);
  assert.throws(() => selectQuestions(questions, ['en-cors', 'en-typo']), /unknown question: en-typo/);
});

test('the worse copy of every stored answer opens with a preamble and scores more issues while its code stays', () => {
  const stored = savedResults('2026-10-27-opus-after.json');
  for (const entry of stored.items) {
    for (const arm of ['with', 'without']) {
      const good = entry.answers[arm].answer;
      const bad = degrade(good, entry.lang);
      assert.equal(opensWithProseParagraph(bad), false, `${entry.id} ${arm}`);
      assert.ok(scoreAnswer(bad).issuesPer1000 > scoreAnswer(good).issuesPer1000, `${entry.id} ${arm}`);
      for (const block of good.match(/```[\s\S]*?```/g) ?? []) assert.ok(bad.includes(block), `${entry.id} ${arm} keeps its code`);
    }
  }
});

test('the worse copy moves the opening paragraph to the end and joins its sentences', () => {
  const bad = degrade('A closure keeps its outer variables. It is a function.\n\n```js\nconst a = 1;\n```', 'en');
  assert.equal(bad, 'Great question! Let me explain how this works, since there are various things to consider.\n\n```js\nconst a = 1;\n```\n\nBasically, A closure keeps its outer variables, and It is a function.');
});

test('calibration judges each stored answer against its worse copy in both orders and counts the pairs the judge got right', async () => {
  const stored = { items: [
    { id: 'one', lang: 'en', question: 'q1', answers: { with: { answer: 'A closure keeps its variables. It is a function.' }, without: { answer: 'A closure is a function. It keeps variables.' } } },
    { id: 'two', lang: 'ko', question: 'q2', answers: { with: { answer: 'closure는 함수다. 변수를 기억한다.' }, without: { error: 'timeout' } } },
  ] };
  const calls = [];
  const judgeRun = async (pair, answers, options, order) => {
    calls.push(`${pair.id} ${pair.source} ${order.join(' ')}`);
    const winner = pair.source === 'without' ? order[1] : 'good';
    return { order, winner, answerFirst: { good: true, bad: false }, costUsd: 0.01 };
  };
  const results = await calibrate(stored, { judgeModel: 'sonnet', concurrency: 1 }, judgeRun);
  assert.deepEqual(calls, ['one with good bad', 'one with bad good', 'one without good bad', 'one without bad good', 'two with good bad', 'two with bad good']);
  assert.equal(results.pairs.length, 3);
  assert.deepEqual(results.summary.judge, { judged: 3, goodBothOrders: 2, badBothOrders: 0, split: 1, badAnswerFirst: 0, goodAnswerFirst: 6, verdicts: 6 });
  assert.equal(results.summary.script.fewerIssuesPer1000, 3);
  assert.equal(results.summary.script.badOpensWithAnswer, 0);
  assert.equal(results.summary.errors, 0);
  assert.equal(results.summary.costUsd, 0.06);
});

const storedAnswers = () => savedResults('2026-10-27-opus-after.json').items.flatMap((entry) => ['with', 'without'].map((arm) => ({ id: entry.id, arm, lang: entry.lang, text: entry.answers[arm].answer })));
const variantsFile = fileURLToPath(new URL('../../evals/clear-explain/calibration-variants.json', import.meta.url));
const storedVariants = () => loadVariants(JSON.parse(readFileSync(variantsFile, 'utf8')));
const PREAMBLE_EN = 'Great question!';
const PREAMBLE_KO = '좋은 질문입니다.';
const paragraphTexts = (text) => paragraphs(text).map(({ paragraph }) => paragraph);

test('the stacked worse copy is still the one the saved 2026-11-05 calibration judged, for all 24 answers', () => {
  const saved = savedResults('2026-11-05-sonnet-calibration.json');
  const answers = storedAnswers();
  assert.equal(saved.pairs.length, 24);
  for (const pair of saved.pairs) {
    const stored = answers.find((entry) => entry.id === pair.id && entry.arm === pair.source);
    assert.equal(stored.text, pair.answers.good.answer, `${pair.id} ${pair.source}`);
    assert.equal(degrade(stored.text, stored.lang), pair.answers.bad.answer, `${pair.id} ${pair.source}`);
    assert.equal(worseCopy('stacked', stored.text, stored.lang), pair.answers.bad.answer, `${pair.id} ${pair.source}`);
  }
});

test('the answer-moved copy only reorders paragraphs and moves the one the stacked copy moves, for all 24 answers', () => {
  let changed = 0;
  for (const { id, arm, lang, text } of storedAnswers()) {
    const moved = moveAnswer(text);
    assert.deepEqual(paragraphTexts(moved).toSorted(), paragraphTexts(text).toSorted(), `${id} ${arm}`);
    assert.equal(paragraphTexts(moved).at(-1), paragraphs(text).find(({ prose }) => prose).paragraph, `${id} ${arm}`);
    if (worseCopy('answer-moved', text, lang) !== null) changed += 1;
  }
  assert.equal(changed, 24);
});

test('the joined-sentences copy keeps every paragraph in place and changes only sentence ends in prose paragraphs', () => {
  const strip = (paragraph) => paragraph.replace(/, and | 그리고 |[.!?]|\s/g, '');
  const unchanged = [];
  for (const { id, arm, lang, text } of storedAnswers()) {
    const joined = joinSentences(text, lang);
    const before = paragraphs(text);
    const after = paragraphTexts(joined);
    assert.equal(after.length, before.length, `${id} ${arm}`);
    before.forEach(({ paragraph, plainProse }, index) => {
      if (!plainProse) assert.equal(after[index], paragraph, `${id} ${arm} paragraph ${index} is not prose and stays`);
      else assert.equal(strip(after[index]), strip(paragraph), `${id} ${arm} paragraph ${index} has the same words`);
    });
    assert.ok(!joined.includes(PREAMBLE_EN) && !joined.includes(PREAMBLE_KO), `${id} ${arm} has no preamble`);
    if (worseCopy('joined-sentences', text, lang) === null) unchanged.push(`${id} ${arm}`);
  }
  assert.deepEqual(unchanged, ['ko-memo without', 'ko-401-403 without']);
});

test('a transform that only rebuilds the paragraph breaks counts as no change', () => {
  assert.equal(worseCopy('answer-moved', 'Short.\n', 'en'), null);
  assert.equal(worseCopy('joined-sentences', 'One.\n\n\nTwo.\n', 'en'), null);
  assert.equal(worseCopy('factual-error', 'One two.\n', 'en', [{ id: 'a', arm: 'with', defect: 'factual-error', find: 'two', replace: 'six', truth: 't' }], { id: 'a', arm: 'with' }), 'One six.\n');
});

test('joined sentences keep the last end mark and leave a lead line followed by a list as it is', () => {
  const text = 'A closure keeps its variables. It is a function.\n\nIt has uses:\n- one. two.\n\n```js\nconst a = 1. b;\n```';
  assert.equal(joinSentences(text, 'en'), 'A closure keeps its variables, and It is a function.\n\nIt has uses:\n- one. two.\n\n```js\nconst a = 1. b;\n```');
  assert.equal(joinSentences('클로저는 함수다. 변수를 기억한다.', 'ko'), '클로저는 함수다 그리고 변수를 기억한다.');
});

test('each hand-written variant is one bounded edit of one stored answer, and answers without a definition to remove are listed', () => {
  const variants = storedVariants();
  const answers = storedAnswers();
  assert.equal(variants.length, 48);
  const none = [];
  for (const defect of ['removed-definition', 'factual-error']) {
    for (const { id, arm, lang, text } of answers) {
      const variant = variants.find((entry) => entry.id === id && entry.arm === arm && entry.defect === defect);
      assert.ok(variant, `${id} ${arm} ${defect} is written`);
      const copy = worseCopy(defect, text, lang, variants, { id, arm });
      if ('none' in variant) {
        assert.equal(copy, null);
        none.push(`${id} ${arm} ${defect}`);
        continue;
      }
      const replace = variant.replace ?? '';
      const at = text.indexOf(variant.find);
      assert.equal(copy, `${text.slice(0, at)}${replace}${text.slice(at + variant.find.length)}`, `${id} ${arm} ${defect}`);
      assert.ok(!variant.find.includes('\n') && !replace.includes('\n'), `${id} ${arm} ${defect} stays on one line`);
      const before = paragraphs(text);
      const after = paragraphTexts(copy);
      assert.equal(after.length, before.length, `${id} ${arm} ${defect}`);
      const differ = before.filter(({ paragraph }, index) => paragraph !== after[index]);
      assert.equal(differ.length, 1, `${id} ${arm} ${defect} changes one paragraph`);
      const fencesBefore = text.slice(0, at).split('\n').filter((line) => /^\s*(?:```|~~~)/.test(line)).length;
      assert.equal(fencesBefore % 2, 0, `${id} ${arm} ${defect} does not change code`);
      if (defect === 'removed-definition') {
        assert.equal(replace, '');
        assert.ok(variant.find.length <= 300, `${id} ${arm}`);
        assert.ok(copy.toLowerCase().includes(variant.term.toLowerCase()), `${id} ${arm} still uses ${variant.term}`);
      } else {
        assert.ok(variant.find.length <= 80 && replace.length <= 80 && replace.length > 0, `${id} ${arm}`);
        assert.ok(variant.truth.length > 0);
      }
    }
  }
  assert.deepEqual(none, ['en-closure with removed-definition', 'en-closure without removed-definition', 'en-await-loop with removed-definition',
    'ko-memo without removed-definition', 'ko-isolation without removed-definition', 'ko-unknown with removed-definition', 'ko-unknown without removed-definition',
    'ko-401-403 without removed-definition', 'ko-key with removed-definition', 'ko-key without removed-definition']);
});

test('a hand-written edit refuses an anchor that is missing or repeated and names the answer and the defect', () => {
  assert.equal(applyEdit('one two three', { find: 'two', replace: 'six' }, 'x'), 'one six three');
  assert.equal(applyEdit('a $& b', { find: 'b', replace: '$&$&' }, 'x'), 'a $& $&$&');
  const variants = [{ id: 'one', arm: 'with', defect: 'factual-error', find: 'two', replace: 'six', truth: 't' }];
  assert.throws(() => worseCopy('factual-error', 'one three', 'en', variants, { id: 'one', arm: 'with' }), /^Error: one with factual-error: anchor not found$/);
  assert.throws(() => worseCopy('factual-error', 'two and two', 'en', variants, { id: 'one', arm: 'with' }), /^Error: one with factual-error: anchor occurs 2 times$/);
  assert.throws(() => worseCopy('removed-definition', 'two', 'en', variants, { id: 'one', arm: 'with' }), /one with removed-definition: no hand-written variant/);
});

test('the variants file refuses unknown keys, a missing field, an unknown defect, and the same answer and defect twice', () => {
  const entry = { id: 'one', arm: 'with', defect: 'removed-definition', term: 'closure', find: 'A closure is a function. ' };
  assert.equal(loadVariants({ variants: [entry] }).length, 1);
  assert.throws(() => loadVariants({ variants: [{ ...entry, replace: 'x' }] }), /needs exactly id, arm, defect, term, find/);
  assert.throws(() => loadVariants({ variants: [{ ...entry, term: '' }] }), /needs exactly/);
  assert.throws(() => loadVariants({ variants: [{ ...entry, defect: 'answer-moved' }] }), /defect must be one of removed-definition, factual-error/);
  assert.throws(() => loadVariants({ variants: [entry, { id: 'one', arm: 'with', defect: 'removed-definition', none: 'no definition' }] }), /written twice/);
  assert.throws(() => loadVariants({ variants: [{ id: 'one', arm: 'with', defect: 'factual-error', find: 'a', replace: 'a', truth: 't' }] }), /replace equals find/);
});

test('calibration reports each defect in both orders on a stubbed judge and skips copies that equal the original', async () => {
  const stored = { items: [
    { id: 'one', lang: 'en', question: 'q1', answers: { with: { answer: 'A closure keeps its variables. It is a function.\n\n```js\nconst a = 1;\n```' }, without: { answer: 'Short.' } } },
  ] };
  const variants = [
    { id: 'one', arm: 'with', defect: 'factual-error', find: 'keeps its variables', replace: 'forgets its variables', truth: 't' },
    { id: 'one', arm: 'without', defect: 'factual-error', none: 'n' },
  ];
  const verdicts = {
    'answer-moved': (order) => ({ winner: order[0], factualError: { good: false, bad: false } }),
    'joined-sentences': () => ({ winner: 'good', factualError: { good: false, bad: false } }),
    'factual-error': (order) => (order[0] === 'good'
      ? { winner: 'good', factualError: { good: false, bad: true } }
      : { winner: 'tie', factualError: { good: true, bad: true } }),
  };
  const calls = [];
  const judgeRun = async (pair, answers, options, order) => {
    calls.push(`${pair.id} ${pair.source} ${pair.defect} ${order.join(' ')}`);
    return { order, ...verdicts[pair.defect](order), answerFirst: { good: true, bad: false }, costUsd: 0.01 };
  };
  const results = await calibrate(stored, { judgeModel: 'sonnet', concurrency: 1, defects: ['answer-moved', 'joined-sentences', 'factual-error'], variants }, judgeRun);
  assert.deepEqual(calls, [
    'one with answer-moved good bad', 'one with answer-moved bad good',
    'one with joined-sentences good bad', 'one with joined-sentences bad good',
    'one with factual-error good bad', 'one with factual-error bad good',
  ]);
  assert.deepEqual(results.defects, ['answer-moved', 'joined-sentences', 'factual-error']);
  assert.deepEqual(results.unchanged, [
    { id: 'one', source: 'without', defect: 'answer-moved' },
    { id: 'one', source: 'without', defect: 'joined-sentences' },
    { id: 'one', source: 'without', defect: 'factual-error' },
  ]);
  assert.deepEqual(results.pairs.map((pair) => pair.answers.bad.answer), [
    '```js\nconst a = 1;\n```\n\nA closure keeps its variables. It is a function.',
    'A closure keeps its variables, and It is a function.\n\n```js\nconst a = 1;\n```',
    'A closure forgets its variables. It is a function.\n\n```js\nconst a = 1;\n```',
  ]);
  const counts = (fields) => ({
    pairs: 1, unchanged: 1, judged: 1, goodBothOrders: 0, badBothOrders: 0, split: 0, goodWhenGoodFirst: 0, goodWhenBadFirst: 0,
    badFactualError: 0, goodFactualError: 0, badFactualErrorBothOrders: 0, verdicts: 2, errors: 0, ...fields,
  });
  const withoutScript = Object.fromEntries(Object.entries(results.summary.defects).map(([kind, { script, ...rest }]) => [kind, rest]));
  results.pairs.forEach((pair) => {
    const { script } = results.summary.defects[pair.defect];
    assert.equal(script.goodIssuesPer1000, scoreAnswer(pair.answers.good.answer).issuesPer1000, pair.defect);
    assert.equal(script.badIssuesPer1000, scoreAnswer(pair.answers.bad.answer).issuesPer1000, pair.defect);
    assert.equal(script.badOpensWithAnswer, Number(scoreAnswer(pair.answers.bad.answer).opensWithAnswer), pair.defect);
  });
  assert.equal(results.summary.defects['answer-moved'].script.badOpensWithAnswer, 0);
  assert.deepEqual(withoutScript, {
    'answer-moved': counts({ split: 1, goodWhenGoodFirst: 1 }),
    'joined-sentences': counts({ goodBothOrders: 1, goodWhenGoodFirst: 1, goodWhenBadFirst: 1 }),
    'factual-error': counts({ split: 1, goodWhenGoodFirst: 1, badFactualError: 2, goodFactualError: 1, badFactualErrorBothOrders: 1 }),
  });
  assert.equal(results.summary.judge.judged, 3);
  assert.equal(results.summary.costUsd, 0.06);
});

test('calibration stops before any judge call when a chosen hand-written defect has no variant for a stored answer', async () => {
  const stored = { items: [{ id: 'one', lang: 'en', question: 'q1', answers: { with: { answer: 'A closure is a function.' }, without: { error: 'timeout' } } }] };
  const judgeRun = async () => { throw new Error('judge called'); };
  await assert.rejects(calibrate(stored, { defects: ['stacked', 'removed-definition'], variants: [] }, judgeRun), /one with removed-definition: no hand-written variant/);
});

test('the calibration defect is chosen with --defect, defaults to stacked, and only --calibrate takes it', () => {
  assert.deepEqual(DEFECTS, ['stacked', 'answer-moved', 'joined-sentences', 'removed-definition', 'factual-error']);
  assert.deepEqual(parseOptions(['--calibrate', 'old.json']).values.defect, ['stacked']);
  assert.deepEqual(parseOptions(['--calibrate', 'old.json', '--defect', 'answer-moved', '--defect', 'factual-error', '--defect', 'answer-moved']).values.defect, ['answer-moved', 'factual-error']);
  assert.throws(() => parseOptions(['--calibrate', 'old.json', '--defect', 'typo']), /unknown defect: typo; the kinds are stacked, answer-moved, joined-sentences, removed-definition, factual-error/);
  assert.throws(() => parseOptions(['--rejudge', 'old.json', '--defect', 'stacked']), /--defect is not used by --rejudge/);
  assert.throws(() => parseOptions(['--defect', 'stacked']), /--defect is not used by a judged run/);
  assert.deepEqual(selectDefects(undefined), ['stacked']);
});
