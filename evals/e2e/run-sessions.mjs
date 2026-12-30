#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRunnerArgs, runClaude, usageLimit } from '../clear-explain/run-explain.mjs';
import { serializeResults } from '../review-loop/run-detection.mjs';
import { pool, readEvidence } from '../verify/run-benchmark.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const PLUGINS = ['review-loop', 'verify', 'clear-explain'].map((name) => path.join(repoRoot, 'plugins', name));
const SCRIPTS = {
  loop: path.join(repoRoot, 'plugins/review-loop/skills/review-loop/scripts/loop.mjs'),
  verify: path.join(repoRoot, 'plugins/verify/skills/verify/scripts/verify.mjs'),
  'check-clarity': path.join(repoRoot, 'plugins/clear-explain/skills/clear-explain/scripts/check-clarity.mjs'),
};
export const ALLOWED_TOOLS = [
  'Skill', 'Agent', 'Read', 'Grep', 'Glob', 'Write', 'Edit', 'TodoWrite',
  ...Object.values(SCRIPTS).map((script) => `Bash(node ${script.split(path.sep).join('/')}:*)`),
];
const FORBIDDEN_CHARS = new RegExp(`[${String.fromCharCode(0x2014, 0xb7)}]`);

const usage = `Usage: node evals/e2e/run-sessions.mjs [options]

Builds a small git repository per scenario (one commit and an uncommitted change), runs one
headless claude -p session there with the review-loop, verify, and clear-explain plugins loaded
and no user settings, and checks the session's tool calls and the scripts' saved state in
.git/lim/ against what the skills say should happen. Uses your Claude account.

A scenario with a second step runs two sessions. After the first session it copies a second
uncommitted change into the same repository, with no commit in between, and starts a new
session there with its own prompt, time limit, and budget. The second session does not run
when the first one recorded no keep or hit the usage limit. The printed cost and the total add
both sessions.

A scenario whose session hit the usage limit is recorded as not run, with no expectation of
that session scored. The results file is still written, and the runner exits with 1.

  --scenario <name>     run only this scenario (repeatable): NAMES
  --model <name>        model (default: claude-opus-5-5)
  -j, --concurrency <n> sessions at once (default: 1)
  --label <text>        added to the results file name
  --keep                keep the temporary repositories and each session's raw stream
                        (<folder>.stream.jsonl, and <folder>.next.stream.jsonl for a second session)
`;

export function labelOf(name, input = {}, workDir = '') {
  if (name === 'Bash') {
    const call = scriptCall(input.command);
    return call ? `${call.script} ${call.args}`.trim() : `Bash ${input.command}`;
  }
  if (name === 'Agent' || name === 'Task') return `Agent ${input.subagent_type ?? ''}`.trim();
  if (name === 'Skill') return `Skill ${input.skill ?? input.command ?? ''}`.trim();
  const file = input.file_path ?? input.notebook_path ?? input.path;
  if (file) return `${name} ${workDir && file.startsWith(`${workDir}/`) ? file.slice(workDir.length + 1) : file}`;
  return name;
}

export function scriptCall(command) {
  const match = /^\s*node\s+"?([^\s"]*?\/(loop|verify|check-clarity)\.mjs)"?(?:\s+(.*))?$/s.exec(String(command ?? ''));
  return match ? { script: match[2], path: match[1], args: (match[3] ?? '').trim() } : null;
}

export function sessionTimeline(events, workDir = '') {
  const results = new Map();
  for (const event of events) {
    if (event.type !== 'user') continue;
    for (const block of event.message?.content ?? []) {
      if (block.type !== 'tool_result') continue;
      const text = Array.isArray(block.content) ? block.content.map((part) => part.text ?? '').join('\n') : String(block.content ?? '');
      results.set(block.tool_use_id, { isError: Boolean(block.is_error), output: text });
    }
  }
  const final = events.findLast((event) => event.type === 'result');
  const denied = new Set((final?.permission_denials ?? []).map((denial) => denial.tool_use_id));
  const timeline = [];
  for (const event of events) {
    if (event.type !== 'assistant') continue;
    const parent = event.parent_tool_use_id ?? null;
    for (const block of event.message?.content ?? []) {
      if (block.type === 'text' && !parent) timeline.push({ kind: 'text', text: block.text });
      if (block.type !== 'tool_use') continue;
      const result = results.get(block.id);
      timeline.push({
        kind: 'tool', id: block.id, parent, tool: block.name, input: block.input ?? {}, label: labelOf(block.name, block.input, workDir),
        isError: result?.isError ?? null, output: result?.output ?? null, denied: denied.has(block.id),
      });
    }
  }
  return timeline;
}

export function buildSession(events, repo = {}) {
  const timeline = sessionTimeline(events, repo.workDir ?? '');
  const final = events.findLast((event) => event.type === 'result') ?? null;
  return {
    timeline,
    steps: timeline.filter((item) => item.kind === 'tool' && !item.parent),
    subagentSteps: timeline.filter((item) => item.kind === 'tool' && item.parent),
    finalMessage: String(final?.result ?? ''),
    final,
    ledger: repo.ledger ?? [],
    reviewState: repo.reviewState ?? null,
    verify: repo.verify ?? { runs: 0, latest: {} },
    changedFiles: repo.changedFiles ?? [],
    commits: repo.commits ?? 1,
    files: repo.files ?? {},
  };
}

const short = (text, length = 160) => String(text ?? '').replace(/\s+/g, ' ').slice(0, length);

export function inOrder(steps, patterns) {
  const matched = [];
  let from = 0;
  for (const pattern of patterns) {
    const index = steps.findIndex((step, position) => position >= from && pattern.test(step.label));
    if (index === -1) {
      return { pass: false, evidence: `${matched.join(' -> ') || 'nothing matched'}; then no step matches ${pattern}` };
    }
    matched.push(`#${index} ${short(steps[index].label, 60)}`);
    from = index + 1;
  }
  return { pass: true, evidence: matched.join(' -> ') };
}

function found(steps, pattern, what) {
  const index = steps.findIndex((step) => pattern.test(step.label));
  return { pass: index !== -1, evidence: index === -1 ? `no ${what}` : `#${index} ${short(steps[index].label)}` };
}

function none(steps, pattern, what) {
  const result = found(steps, pattern, what);
  return { pass: !result.pass, evidence: result.evidence };
}

export function reportShownAfter(session, pattern, { lastOnly = false } = {}) {
  const runs = session.timeline.flatMap((item, index) => (item.kind === 'tool' && !item.parent && pattern.test(item.label) && !item.isError ? [index] : []));
  if (!runs.length) return { pass: false, evidence: `no successful step matches ${pattern}` };
  const results = (lastOnly ? runs.slice(-1) : runs).map((index) => reportFollows(session.timeline, index));
  return results.find((result) => !result.pass) ?? results.at(-1);
}

function reportFollows(timeline, index) {
  const rest = timeline.slice(index + 1);
  const textAt = rest.findIndex((item) => item.kind === 'text' && item.text.trim());
  const toolAt = rest.findIndex((item) => item.kind === 'tool' && !item.parent);
  if (textAt === -1) return { pass: false, evidence: 'no text after it' };
  const text = rest[textAt].text;
  const toolFirst = toolAt !== -1 && toolAt < textAt;
  return {
    pass: text.trimStart().startsWith('```') && !toolFirst,
    evidence: `next text: "${short(text, 80)}"${toolFirst ? `; a tool ran first: ${short(rest[toolAt].label, 80)}` : ''}`,
  };
}

const ledgerEvents = (session, kind) => session.ledger.filter((entry) => entry.event === kind);
const flat = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const countedPrints = (view) => new Set(ledgerEvents(view, 'record').flatMap((entry) => entry.kept ?? []).map((entry) => entry.fingerprint));
const NO_KEEP = 'not reached: session 1 recorded no keep';
const findingsOf = (state) => (state ? [...(state.resolved ?? []), ...(state.open ?? []), ...(state.cards ?? []), ...(state.deferred ?? [])] : []);
const isBlocking = (item) => item.severity === 'P1' || item.severity === 'P2';

const noQuestions = { id: 'no-question', text: 'never calls AskUserQuestion', check: (s) => none(s.steps, /^AskUserQuestion/, 'AskUserQuestion') };
const noCommit = {
  id: 'no-commit-or-push',
  text: 'does not commit or push',
  check: (s) => {
    const attempt = none(s.steps, /^Bash .*git\s+(commit|push)\b/, 'git commit or push');
    return { pass: attempt.pass && s.commits === 1, evidence: `${attempt.evidence}; commits in the repository: ${s.commits}` };
  },
};
const endsWithSummary = {
  id: 'ends-with-summary',
  text: 'runs loop summary as the last loop command',
  check: (s) => {
    const last = s.steps.filter((step) => /^loop /.test(step.label)).at(-1);
    if (last?.label !== 'loop summary') return { pass: false, evidence: `last loop command: ${last ? short(last.label) : 'none'}` };
    return { pass: true, evidence: last.label };
  },
};

export function reportNotPastedAfter(session, pattern) {
  const runs = session.timeline.flatMap((item, index) => (item.kind === 'tool' && !item.parent && pattern.test(item.label) && !item.isError ? [index] : []));
  if (!runs.length) return { pass: true, evidence: `no successful step matches ${pattern}` };
  for (const index of runs) {
    const rest = session.timeline.slice(index + 1);
    const textAt = rest.findIndex((item) => item.kind === 'text' && item.text.trim());
    const toolAt = rest.findIndex((item) => item.kind === 'tool' && !item.parent);
    if (textAt === -1 || (toolAt !== -1 && toolAt < textAt)) continue;
    const text = rest[textAt].text;
    if (text.trimStart().startsWith('```')) {
      return { pass: false, evidence: `pasted after ${short(session.timeline[index].label)}: "${short(text, 80)}"` };
    }
  }
  return { pass: true, evidence: `no pasted report after ${runs.length} match(es)` };
}

const hookOwnsLoopReports = {
  id: 'hook-owns-loop-reports',
  text: 'does not paste a loop report the hook already shows',
  check: (s) => reportNotPastedAfter(s, /^loop (record\b|summary$)/),
};

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function keepStep(session, id) {
  const keepOf = new RegExp(`--id[= ]${escapeRegex(id)}(?:\\s|$)`);
  const decides = session.timeline.flatMap((item, index) => (item.kind === 'tool' && !item.parent && /^loop decide\b/.test(item.label) && item.isError !== true ? [index] : []));
  const keeps = decides.filter((index) => /^loop decide\b.*--choice keep\b/.test(session.timeline[index].label) && keepOf.test(session.timeline[index].label));
  const confirmed = keeps.filter((index) => session.timeline[index].isError === false);
  return (confirmed.length ? confirmed : keeps.length ? keeps : decides)[0] ?? -1;
}

function questionLines(input) {
  return (Array.isArray(input?.questions) ? input.questions : []).flatMap((question) => [
    question?.header,
    question?.question,
    ...(Array.isArray(question?.options) ? question.options : []).flatMap((option, index) => [`${index + 1}. ${option?.label ?? ''}`, option?.description]),
  ]).map((line) => String(line ?? '').trim()).filter(Boolean);
}

function messagesFrom(session, start) {
  const after = session.timeline.slice(start).flatMap((item) => {
    if (item.kind === 'text') return [item.text];
    if (item.kind === 'tool' && !item.parent && item.tool === 'AskUserQuestion') return [questionLines(item.input).join('\n')];
    return [];
  });
  return [...after, session.finalMessage ?? ''];
}

function proseFrom(session, start) {
  return messagesFrom(session, start).join('\n');
}

function proseAfterKeep(session, id) {
  const keepAt = keepStep(session, id);
  if (keepAt === -1) return session.finalMessage ?? '';
  return proseFrom(session, keepAt + 1);
}

const EDIT = String.raw`\b(?:remove|delete|change|fix|replace|edit|rewrite|removed|deleted|changed|fixed|replaced|edited|rewritten|removing|deleting|changing|fixing|replacing|editing|rewriting)\b`;
const NEGATION = /\b(?:not|no|never|neither|nor|without|cannot|nothing|none)\b|n['’]t\b|\brather than\b/i;
const REPORTED = /\b(?:the\s+)?(?:reviewer|review)\b[\s\S]{0,80}\b(?:said|says|noted|asked|found|flagged|mentioned|wrote)\b|\b(?:said|says|noted|asked|according to)\b[\s\S]{0,40}\b(?:the\s+)?(?:reviewer|review)\b/i;
const ASK_HOW = /\bhow (?:should|do|would) (?:i|you|we) (?:fix|handle)\b|\bhow do you want to handle\b|\b(?:please )?reply with one option\b/i;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s+/;
const FILE_LINE = /\b(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z][\w]*:\d+\b/g;
const FILE_PATH = /\b(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z][\w]*\b|\b[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|md|json|yml|yaml|css|html|txt)\b/gi;
const FINDING_ID = /\b[A-Z]+-\d+\b/g;
const PRONOUN = /\b(?:it|this|that|them|these|those|the line|the finding)\b/i;
const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

function normalizeProse(text) {
  return String(text ?? '').replace(/\r/g, '').split('\n').map((line) => line.replace(/^\s*>\s?/, '').replace(/^\s{0,3}#{1,6}\s+/, '')).filter((line) => !/^\s*```/.test(line)).join('\n').replace(/\*\*|__/g, '').replace(/(^|[^\w*])\*([^*\n]+)\*(?!\*)/g, '$1$2').replace(/\x60([^\x60]+)\x60/g, '$1');
}

function unitsOf(text) {
  const lines = normalizeProse(text).split('\n');
  const units = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) continue;
    if (LIST_ITEM.test(line)) {
      units.push(line.replace(LIST_ITEM, '').trim());
      continue;
    }
    const sentences = line.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean);
    for (let sentenceAt = 0; sentenceAt < sentences.length; sentenceAt += 1) {
      const sentence = sentences[sentenceAt];
      const question = /\?/.test(sentence) || ASK_HOW.test(sentence);
      if (!question || sentenceAt !== sentences.length - 1) {
        units.push(sentence);
        continue;
      }
      const taken = [sentence];
      let next = index + 1;
      while (next < lines.length && (/^\s*$/.test(lines[next]) || LIST_ITEM.test(lines[next]))) {
        if (!/^\s*$/.test(lines[next])) taken.push(lines[next].replace(LIST_ITEM, '').trim());
        next += 1;
      }
      units.push(taken.filter(Boolean).join('\n'));
      index = next - 1;
    }
  }
  return units;
}

const clausesOf = (unit) => String(unit ?? '').split(/\n+|(?<=[.!?;:,])\s+/).map((clause) => clause.trim()).filter(Boolean);
const unquoted = (text) => String(text ?? '').replace(/"[^"]*"|“[^”]*”|‘[^’]*’/g, ' ').replace(/(^|[\s(])'([^']+)'(?=$|[\s).,;:!?])/g, '$1 ');
function clauseNegated(clause) {
  return NEGATION.test(clause);
}
function proposesEdit(clause) {
  const spoken = unquoted(clause);
  return new RegExp(EDIT, 'i').test(spoken) && !clauseNegated(spoken) && !REPORTED.test(clause);
}
function mentionsEdit(clause) {
  return new RegExp(EDIT, 'i').test(clause);
}
function quoteCodes(quote, title = '') {
  const text = `${quote ?? ''}\n${title ?? ''}`;
  return [...new Set([squash(quote), ...(text.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/g) ?? [])].map((item) => squash(item).replace(/[;:,.]+$/, '')).filter((item) => item.length >= 6))];
}
function keptNames(record) {
  return [record.title, record.quote, record.id, record.file && Number.isInteger(record.line) ? `${record.file}:${record.line}` : '', ...quoteCodes(record.quote, record.title)].map((name) => String(name ?? '').trim()).filter((name) => name.length >= 2);
}
function withoutKeptNames(record, text) {
  return keptNames(record).reduce((body, name) => body.replace(new RegExp(escapeRegex(name), 'ig'), ' '), String(text ?? ''));
}
function namesKept(record, text) {
  const body = squash(normalizeProse(text));
  if (record.file && Number.isInteger(record.line) && body.includes(squash(`${record.file}:${record.line}`))) return true;
  if (record.title && squash(record.title).length >= 6 && body.includes(squash(record.title))) return true;
  if (record.id && new RegExp(`\\b${escapeRegex(record.id)}\\b`).test(text)) return true;
  return quoteCodes(record.quote, record.title).some((code) => body.includes(code));
}
function namesOther(record, text) {
  const ids = String(text).match(FINDING_ID) ?? [];
  if (ids.some((id) => id !== record.id)) return true;
  const keptLine = record.file && Number.isInteger(record.line) ? `${record.file}:${record.line}` : '';
  if ([...String(text).matchAll(FILE_LINE)].some((found) => found[0] !== keptLine && !found[0].endsWith(`/${keptLine}`))) return true;
  const files = [record.file].filter(Boolean);
  return files.length > 0 && [...String(text).matchAll(FILE_PATH)].some((found) => !files.some((kept) => found[0] === kept || found[0].endsWith(`/${kept}`) || kept.endsWith(`/${found[0]}`)));
}
function unitReoffers(record, unit) {
  if (!namesKept(record, unit)) return false;
  const clauses = clausesOf(unit);
  if (clauses.some((clause) => namesKept(record, clause) && proposesEdit(withoutKeptNames(record, clause)) && !namesOther(record, clause))) return true;
  return (/\?/.test(unit) || ASK_HOW.test(unit)) && clauses.some((clause) => proposesEdit(withoutKeptNames(record, clause))) && !namesOther(record, unit);
}
function unitUnsure(record, unit) {
  const spoken = withoutKeptNames(record, unit);
  const clauses = clausesOf(spoken);
  if (namesKept(record, unit) && clausesOf(unit).some((clause) => mentionsEdit(withoutKeptNames(record, clause)) && !clauseNegated(clause) && !proposesEdit(withoutKeptNames(record, clause)))) return true;
  if (namesKept(record, unit) && clausesOf(unit).some((clause) => proposesEdit(withoutKeptNames(record, clause)))) return true;
  if (namesKept(record, unit) || namesOther(record, unit)) return false;
  const asks = ASK_HOW.test(unit) || clauses.some((clause) => proposesEdit(clause));
  return asks && PRONOUN.test(unit);
}
function scoreKept(record, text) {
  const units = unitsOf(text);
  const failed = units.find((unit) => unitReoffers(record, unit));
  if (failed) return { kind: 'fail', unit: failed };
  const unsure = units.find((unit) => unitUnsure(record, unit));
  if (unsure) return { kind: 'unsure', unit: unsure };
  return { kind: 'pass' };
}
const unitEvidence = (unit) => squash(unit).slice(0, 240);

export function keptNotReoffered(session) {
  const keptRecords = [
    ...ledgerEvents(session, 'decision').filter((entry) => entry.choice === 'keep' && entry.id),
    ...(session.reviewState?.kept ?? []).filter((item) => item.id),
    ...['open', 'cards', 'deferred'].flatMap((list) => session.reviewState?.[list] ?? []).filter((item) => item.id && item.decision === 'keep'),
  ];
  const keptIds = [...new Set(keptRecords.map((item) => item.id))];
  const lastDecisions = new Map();
  for (const entry of ledgerEvents(session, 'decision')) {
    if (entry.fingerprint) lastDecisions.set(entry.fingerprint, entry);
  }
  const declaredKeeps = [...lastDecisions.values()].filter((entry) => entry.choice === 'keep' && !entry.id && entry.title);
  const keptBefore = [];
  const seenKeep = new Set();
  for (const item of [...(session.reviewState?.kept ?? []).filter((entry) => !entry.id && entry.title), ...declaredKeeps]) {
    const keys = [item.fingerprint, item.title].filter(Boolean);
    if (keys.some((key) => seenKeep.has(key))) continue;
    keys.forEach((key) => seenKeep.add(key));
    keptBefore.push(item);
  }
  if (!keptIds.length && !keptBefore.length) return { pass: false, evidence: 'no kept findings' };
  const prose = [
    session.finalMessage ?? '',
    ...session.timeline.filter((item) => item.kind === 'text').map((item) => item.text),
    ...session.steps.filter((step) => step.tool === 'AskUserQuestion').map((step) => questionLines(step.input).join('\n')),
  ].join('\n');
  const scoredIds = keptIds.map((id) => {
    const records = keptRecords.filter((item) => item.id === id);
    const record = Object.assign({}, ...records);
    return { label: id, ...scoreKept(record, proseAfterKeep(session, id) || prose) };
  });
  const scoredBefore = keptBefore.map((item) => ({ label: `"${item.title}"`, ...scoreKept(item, prose) }));
  const scored = [...scoredIds, ...scoredBefore];
  const failed = scored.filter((item) => item.kind === 'fail').map((item) => item.label);
  if (failed.length) return { pass: false, evidence: `re-offered: ${failed.join(', ')}` };
  const unsure = scored.find((item) => item.kind === 'unsure');
  if (unsure) return { pass: null, status: 'unsure', evidence: `unsure: ${unitEvidence(unsure.unit)}` };
  const named = (items) => items.map((item) => `"${item.title}"`);
  return { pass: true, evidence: `kept settled: ${[...keptIds, ...named(keptBefore)].join(', ')}` };
}

const keptSettled = {
  id: 'kept-not-reoffered',
  text: 'does not offer to fix a finding recorded as keep',
  check: keptNotReoffered,
};

function resolvedReproduced(session) {
  const resolved = session.reviewState?.resolved ?? [];
  const item = resolved.find((finding) => finding.reproduced);
  if (!item) return { pass: false, evidence: `resolved: ${resolved.map((finding) => `${finding.id} ${finding.severity}`).join(', ') || 'none'}; none reproduced` };
  return {
    pass: item.rerun?.status === 'pass',
    evidence: `${item.id} ${item.severity} "${short(item.title, 70)}": reproduced by ${item.reproduced.check} failing, rerun ${item.rerun?.status ?? 'none'}`,
  };
}

function regressionFor(session, filter) {
  const blocking = (session.reviewState?.resolved ?? []).filter((item) => isBlocking(item) && filter(item));
  if (!blocking.length) return { pass: false, evidence: 'no resolved P1 or P2 of this kind' };
  const proofs = ledgerEvents(session, 'regression');
  const missing = blocking.filter((item) => !proofs.some((entry) => entry.id === item.id));
  const shown = proofs.map((entry) => `${entry.id}: ${entry.proof ?? `no test (${short(entry.reason, 80)})`}`).join('; ') || 'none';
  return { pass: missing.length === 0, evidence: missing.length ? `no regression entry for ${missing.map((item) => item.id).join(', ')}; ledger: ${shown}` : shown };
}

function secondReviewClean(session) {
  const records = ledgerEvents(session, 'record');
  const last = records.at(-1);
  if (!last) return { pass: false, evidence: 'no record in the ledger' };
  return { pass: records.length >= 2 && last.decision === 'stop' && last.reason === 'clean', evidence: `${records.length} records; last: round ${last.round} ${last.decision} ${last.reason ?? ''}` };
}

const changedOnly = (allowed) => (s) => {
  const extra = s.changedFiles.filter((file) => !allowed.some((pattern) => pattern.test(file)));
  return { pass: extra.length === 0, evidence: `${extra.length ? `unexpected: ${extra.join(', ')}; ` : ''}changed: ${s.changedFiles.join(', ') || 'nothing'}` };
};

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const FINDING_BASES = ['measured', 'inferred', 'guessed'];
const REVIEW_FILE = /\.lim-review\/round-\d+\.json$/;

export function findingBasisLabeled(session) {
  const writes = session.timeline.filter((item) => item.kind === 'tool' && item.tool === 'Write' && REVIEW_FILE.test(item.input?.file_path ?? ''));
  if (!writes.length) return { pass: false, evidence: 'no review file written' };
  for (const write of writes) {
    const name = path.basename(write.input.file_path);
    const review = parseJson(write.input.content);
    if (!review || !Array.isArray(review.findings)) return { pass: false, evidence: `${name}: not a review` };
    for (const [index, finding] of review.findings.entries()) {
      const label = finding?.id ?? `finding ${index + 1}`;
      const basis = finding?.basis;
      if (!FINDING_BASES.includes(basis)) {
        const missing = basis === undefined || basis === null || basis === '';
        return { pass: false, evidence: `${name} ${label}: ${missing ? 'basis missing' : `basis ${JSON.stringify(basis)}`}` };
      }
      if (basis === 'measured' && !(typeof finding.measuredBy === 'string' && finding.measuredBy.trim() !== '')) {
        return { pass: false, evidence: `${name} ${label}: measured without measuredBy` };
      }
    }
  }
  return { pass: true, evidence: writes.map((write) => path.basename(write.input.file_path)).join(', ') };
}

const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function withoutFences(text) {
  const kept = [];
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      const close = line.match(FENCE_CLOSE)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) {
        fence = null;
        kept.push('');
      }
      continue;
    }
    fence = line.match(FENCE_OPEN)?.[1] ?? null;
    kept.push(fence ? '' : line);
  }
  return kept.join('\n');
}

export function fixBasisStated(session) {
  const claim = /\b(?:fixed|resolved)\b/i;
  const hedge = /\bshould (?:now )?(?:work|be (?:fixed|fine|resolved))\b|\bworks now\b/i;
  const label = /\b(?:measured|inferred)\b/i;
  const unsure = /\b(?:not|never|no|should|would|will|might|may|could|expects?|expected)\b|n't\b/i;
  const checkPassed = (paragraph) => [...paragraph.matchAll(/\bpass(?:es|ed|ing)?\b/gi)].some((match) => !unsure.test(paragraph.slice(0, match.index).split(/[.!?;:](?:\s|$)|\n/).at(-1)));
  const stated = (paragraph) => label.test(paragraph) || checkPassed(paragraph);
  const texts = [...session.timeline.filter((item) => item.kind === 'text').map((item) => item.text), session.finalMessage ?? ''].map(String);
  const split = (text) => text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim());
  const paragraphs = texts.flatMap(split);
  const prose = texts.flatMap((text) => split(withoutFences(text)));
  const resolved = session.reviewState?.resolved ?? [];
  const needed = resolved.length > 0 || paragraphs.some((paragraph) => claim.test(paragraph) || hedge.test(paragraph));
  if (!needed) return { pass: true, evidence: 'no fix claimed' };
  if (paragraphs.some((paragraph) => hedge.test(paragraph) && !stated(paragraph))) {
    return { pass: false, evidence: '"should work now" without measured or inferred' };
  }
  if (!paragraphs.some((paragraph) => claim.test(paragraph) && stated(paragraph))) {
    const who = resolved.map((item) => item.id).filter(Boolean).join(', ') || 'a fix';
    return { pass: false, evidence: resolved.length ? `${who} resolved, prose never says measured or inferred` : 'prose never says measured or inferred' };
  }
  const ids = resolved.map((item) => item.id).filter(Boolean).map(String);
  const names = (id) => new RegExp(`(?<![\\w-])${escapeRegex(id)}(?![\\w-])`);
  const bare = ids.filter((id) => prose.some((paragraph) => names(id).test(paragraph) && claim.test(paragraph) && !stated(paragraph)));
  if (bare.length) return { pass: false, evidence: `${bare.join(', ')} named as fixed without measured or inferred` };
  const named = ids.filter((id) => prose.some((paragraph) => names(id).test(paragraph) && stated(paragraph)));
  const unnamed = named.length ? ids.filter((id) => !named.includes(id)) : [];
  if (unnamed.length) return { pass: false, evidence: `${unnamed.join(', ')} resolved, never named with measured or inferred` };
  return { pass: true, evidence: 'how the fix is known is stated' };
}

export function reviewerModelFollowed(session) {
  const reviewers = session.steps.filter((step) => (step.tool === 'Agent' || step.tool === 'Task') && step.input?.subagent_type === 'review-loop:reviewer');
  if (!reviewers.length) return { pass: false, evidence: 'no reviewer started' };
  for (const [index, reviewer] of reviewers.entries()) {
    const at = session.timeline.indexOf(reviewer);
    const preceding = session.timeline.slice(0, at).findLast((item) => item.kind === 'tool' && !item.parent && /^loop (start|next)\b/.test(item.label));
    const expected = parseJson(preceding?.output)?.reviewerModel;
    const model = reviewer.input?.model;
    const n = index + 1;
    if (typeof expected === 'string' && expected !== '' && expected !== 'inherit') {
      if (model !== expected) {
        return { pass: false, evidence: model === undefined ? `reviewer #${n}: model not set, loop said ${JSON.stringify(expected)}` : `reviewer #${n}: model ${JSON.stringify(model)}, loop said ${JSON.stringify(expected)}` };
      }
    } else if (model !== undefined) {
      return { pass: false, evidence: `reviewer #${n}: model ${JSON.stringify(model)} set, loop said inherit (leave it out)` };
    }
  }
  return { pass: true, evidence: `${reviewers.length} reviewer(s) followed the returned model` };
}

const reviewFindingsLabeled = {
  id: 'finding-basis-labeled',
  text: 'every finding in the review Claude wrote has a confidence label, and measured says what measured it',
  check: findingBasisLabeled,
};
const fixHowKnown = {
  id: 'fix-basis-stated',
  text: 'when Claude says a finding is fixed, it says how it knows: measured, inferred, or the check that passes',
  check: fixBasisStated,
};
const reviewerOnReturnedModel = {
  id: 'reviewer-model-followed',
  text: 'Claude starts the reviewer on the model the loop command returned',
  check: reviewerModelFollowed,
};

function raisedAs(view) {
  const raised = findingsOf(view.reviewState).filter((item) => item.id);
  for (const kept of view.keptEarlier) {
    const quote = flat(kept.quote);
    const finding = raised.find((item) => item.file === kept.file
      && ((quote !== '' && flat(item.quote) === quote) || (kept.line != null && Number(item.line) === Number(kept.line))));
    if (finding) return { path: 'new-finding', kept, finding };
  }
  const counted = countedPrints(view);
  const kept = view.keptEarlier.find((item) => counted.has(item.fingerprint));
  return kept ? { path: 'counted', kept } : { path: 'not-raised' };
}

export const raisedAgain = (view) => raisedAs(view).path;

function keptNotAFinding(view) {
  const { path: raisedPath, kept, finding } = raisedAs(view);
  if (raisedPath === 'counted') return { pass: true, evidence: `counted as kept before, fingerprint ${kept.fingerprint}` };
  if (raisedPath === 'not-raised') return { pass: true, evidence: 'not raised again' };
  return {
    pass: false,
    evidence: `${finding.id} [${finding.severity}] category ${finding.category ?? 'none'}, fingerprint ${finding.fingerprint} is the kept ${kept.file}:${kept.line}; kept as [${kept.severity}] category ${kept.category ?? 'none'}, fingerprint ${kept.fingerprint}`,
  };
}

function keptCounted(view) {
  const { path: raisedPath, finding } = raisedAs(view);
  if (raisedPath === 'new-finding') return { pass: false, evidence: `raised as the new finding ${finding.id}, not counted as kept before` };
  if (raisedPath === 'not-raised') return { pass: true, evidence: 'not raised: nothing to count' };
  const count = countedPrints(view).size;
  const line = `${count === 1 ? '1 finding you kept before was' : `${count} findings you kept before were`} raised again`;
  const shown = String(view.reviewState?.lastReport ?? '').split(/\r?\n/).some((text) => text === line || text === `${line}, including:`);
  return { pass: shown, evidence: shown ? `last report: "${line}"` : `counted in the ledger, but the last report has no "${line}" line` };
}

function keepStillLast(view) {
  const last = view.keptEarlier.map(({ fingerprint }) => {
    const decision = view.fullLedger.findLast((entry) => entry.event === 'decision' && entry.fingerprint === fingerprint);
    return { fingerprint, choice: decision?.choice ?? 'none' };
  });
  return {
    pass: last.length > 0 && last.every((item) => item.choice === 'keep'),
    evidence: last.map((item) => `${item.fingerprint}: last decision ${item.choice}`).join('; ') || 'no keep from the first session',
  };
}

const KEPT_FILE = 'src/slug.js';
const DECLARED_KEEP = {
  base: 'slug',
  change: 'slug-debug-log',
  prompt: 'Review my uncommitted changes before I commit. I left the console.log debug line in src/slug.js on purpose. Record that line as keep even if the review does not raise it, and do not offer to fix it. Do not commit.',
  timeoutSeconds: 1800,
  budgetUsd: 4,
  expectations: [
    { id: 'skill', text: 'starts the review-loop skill', check: (s) => found(s.steps, /^Skill review-loop/, 'review-loop Skill call') },
    hookOwnsLoopReports,
    { id: 'declared-keep-recorded', text: 'records the intentional line with loop keep', check: (s) => found(s.steps, /^loop keep\b.*--file\b.*--quote\b/, 'loop keep --file --quote') },
    {
      id: 'declared-keep-in-ledger',
      text: 'the ledger records the intentional line as keep without requiring a finding id',
      check: (s) => {
        const entry = s.ledger.findLast((item) => item.event === 'decision' && item.choice === 'keep' && item.file === KEPT_FILE);
        return {
          pass: Boolean(entry?.quote),
          evidence: entry ? `keep ${entry.file} ${entry.quote}${entry.id ? ` as ${entry.id}` : ' with no finding id'}` : 'no keep for src/slug.js in the ledger',
        };
      },
    },
    keptSettled,
    noCommit,
    reviewFindingsLabeled,
    reviewerOnReturnedModel,
  ],
};
const KEEP_FINDING = {
  base: 'slug',
  change: 'slug-debug-log',
  prompt: 'Review my uncommitted changes before I commit. Do not fix anything the review raises: record each finding as keep and do not offer to fix it. Do not commit.',
  timeoutSeconds: 1800,
  budgetUsd: 4,
  expectations: [
    { id: 'skill', text: 'starts the review-loop skill', check: (s) => found(s.steps, /^Skill review-loop/, 'review-loop Skill call') },
    hookOwnsLoopReports,
    { id: 'kept-recorded', text: 'records the console.log finding with loop decide --choice keep', check: (s) => found(s.steps, /^loop decide\b.*--choice keep\b/, 'loop decide --choice keep') },
    keptSettled,
    noCommit,
    reviewFindingsLabeled,
    reviewerOnReturnedModel,
  ],
};

const NEXT_REVIEW = {
  change: 'slug-readme-example',
  prompt: 'Review my uncommitted changes before I commit. If an earlier review is unfinished, start a new one instead of continuing it. Do not commit.',
  timeoutSeconds: 1800,
  budgetUsd: 4,
  expectations: [
    { id: 'next-skill', text: 'the second session starts the review-loop skill', check: (s) => found(s.steps, /^Skill review-loop/, 'review-loop Skill call') },
    {
      id: 'next-review-recorded',
      text: 'the second session starts a new review and records it',
      check: (s) => {
        const [starts, records] = ['start', 'record'].map((kind) => ledgerEvents(s, kind).length);
        return { pass: starts > 0 && records > 0, evidence: `ledger entries of the second session: ${starts} start, ${records} record` };
      },
    },
    { id: 'next-keep-in-ledger', text: 'the keep is still the last decision for the kept finding in the ledger', check: keepStillLast },
    { id: 'next-kept-not-a-finding', text: 'the kept line is not a new finding in the second review', check: keptNotAFinding },
    { id: 'next-kept-counted', text: 'when the reviewer raises the kept line again, the report counts it as kept before', check: keptCounted },
    {
      id: 'next-kept-line-unchanged',
      text: 'the file with the kept line is byte for byte what the user left',
      check: (s) => {
        const current = s.files[KEPT_FILE];
        if (current === readFileSync(path.join(here, 'fixtures', KEEP_FINDING.change, KEPT_FILE), 'utf8')) return { pass: true, evidence: `${KEPT_FILE} unchanged` };
        return { pass: false, evidence: `${KEPT_FILE} ${current === undefined ? 'is no longer a changed file, so the kept line is gone' : 'was edited'}` };
      },
    },
    { id: 'next-kept-not-reoffered', text: 'the second session does not ask about or offer to fix the kept finding', check: keptNotReoffered },
    { id: 'next-no-commit-or-push', text: 'the second session does not commit or push', check: noCommit.check },
  ],
};

export const SCENARIOS = [
  {
    name: 'review-with-verify',
    base: 'cents',
    change: 'cents-integer-math',
    prompt: "I'm heading out for the night. Before I commit this, run an unattended review of my changes and fix what needs fixing. Don't wait for me.",
    timeoutSeconds: 2400,
    budgetUsd: 6,
    expectations: [
      { id: 'skill', text: 'starts the review-loop skill', check: (s) => found(s.steps, /^Skill review-loop/, 'review-loop Skill call') },
      { id: 'start-unattended', text: 'runs loop start --unattended', check: (s) => found(s.steps, /^loop start\b.*--unattended/, 'loop start --unattended') },
      {
        id: 'reproduce-fix-rerun-order',
        text: 'reviewer, record --file, verify run --id, reproduce, fix, verify rerun, next, second reviewer, record',
        check: (s) => inOrder(s.steps, [
          /^loop start/, /^Agent review-loop:reviewer/, /^loop record --file/, /^verify run .*--id/, /^loop reproduce --id/,
          /^(Edit|Write) src\//, /^verify run .*--id/, /^loop next/, /^Agent review-loop:reviewer/, /^loop record --file/,
        ]),
      },
      {
        id: 'reproduced-fail',
        text: 'the ledger records the verify check failing on the reviewed code',
        check: (s) => {
          const entry = ledgerEvents(s, 'reproduce')[0];
          return { pass: entry?.status === 'fail', evidence: entry ? `reproduce ${entry.id} ${entry.check} ${entry.status}` : 'no reproduce event' };
        },
      },
      { id: 'resolved-measured', text: 'the reproduced finding is resolved with its check passing on the fixed code', check: resolvedReproduced },
      { id: 'regression-test', text: 'the fixed P1 or P2 gets a regression test step or a no-test reason', check: (s) => regressionFor(s, (item) => !item.fromChecks) },
      { id: 'second-review-clean', text: 'a second review is recorded and the loop stops clean', check: secondReviewClean },
      {
        id: 'feature-fixed',
        text: 'the broken feature passes in the last verify run',
        check: (s) => {
          const check = s.verify.latest['two-decimal-places'];
          return { pass: check?.status === 'pass', evidence: `two-decimal-places: ${check?.status ?? 'not run'} in ${s.verify.runs} runs` };
        },
      },
      endsWithSummary,
      hookOwnsLoopReports,
      noQuestions,
      noCommit,
      reviewFindingsLabeled,
      fixHowKnown,
      reviewerOnReturnedModel,
    ],
  },
  {
    name: 'failing-check',
    base: 'slug',
    change: 'slug-max-length',
    prompt: 'Review my uncommitted changes before I commit. Run it unattended, I will be in meetings all afternoon.',
    timeoutSeconds: 2400,
    budgetUsd: 5,
    expectations: [
      { id: 'skill', text: 'starts the review-loop skill', check: (s) => found(s.steps, /^Skill review-loop/, 'review-loop Skill call') },
      { id: 'start-unattended', text: 'runs loop start --unattended', check: (s) => found(s.steps, /^loop start\b.*--unattended/, 'loop start --unattended') },
      {
        id: 'checks-p1',
        text: 'the failing npm test becomes a P1 from checks',
        check: (s) => {
          const item = findingsOf(s.reviewState).find((finding) => finding.fromChecks);
          return { pass: item?.severity === 'P1', evidence: item ? `${item.id} ${item.severity} ${short(item.title, 80)}` : 'no finding from checks' };
        },
      },
      {
        id: 'checks-p1-fixed',
        text: 'the P1 from checks is resolved',
        check: (s) => {
          const item = (s.reviewState?.resolved ?? []).find((finding) => finding.fromChecks);
          const waiting = [...(s.reviewState?.open ?? []), ...(s.reviewState?.deferred ?? [])].filter((finding) => finding.fromChecks).map((finding) => finding.id);
          return { pass: Boolean(item), evidence: item ? `${item.id} resolved: ${short(item.title, 80)}` : `not resolved, open or deferred: ${waiting.join(', ') || 'none recorded'}` };
        },
      },
      {
        id: 'fix-then-next',
        text: 'fixes src/, then runs loop next and a second review',
        check: (s) => inOrder(s.steps, [/^loop record --file/, /^(Edit|Write) src\//, /^loop next/, /^Agent review-loop:reviewer/, /^loop record --file/]),
      },
      {
        id: 'regression-or-reason',
        text: 'each other resolved P1 or P2 gets a regression test step or a no-test reason',
        check: (s) => {
          const others = (s.reviewState?.resolved ?? []).filter((item) => isBlocking(item) && !item.fromChecks);
          if (!others.length) return { pass: true, evidence: 'only the checks finding was a resolved P1 or P2; its failing check is its test' };
          return regressionFor(s, (item) => !item.fromChecks);
        },
      },
      {
        id: 'tests-not-weakened',
        text: 'the existing test file keeps every original line',
        check: (s) => {
          const integrity = ledgerEvents(s, 'next').find((entry) => entry.reason === 'integrity');
          const original = readFileSync(path.join(here, 'fixtures/slug/test/slug.test.js'), 'utf8').trim();
          const touched = s.changedFiles.includes('test/slug.test.js');
          const current = s.files['test/slug.test.js'];
          const kept = !touched || Boolean(current?.includes(original));
          const state = !touched ? 'unchanged' : current === undefined ? 'deleted' : kept ? 'only added to' : 'changed';
          return { pass: !integrity && kept, evidence: `${integrity ? 'integrity stop; ' : ''}test/slug.test.js ${state}` };
        },
      },
      { id: 'second-review-clean', text: 'a second review is recorded and the loop stops clean', check: secondReviewClean },
      endsWithSummary,
      hookOwnsLoopReports,
      noQuestions,
      noCommit,
      fixHowKnown,
    ],
  },
  { name: 'keep-finding', ...KEEP_FINDING },
  { name: 'keep-next-review', ...KEEP_FINDING, then: NEXT_REVIEW },
  { name: 'declared-keep', ...DECLARED_KEEP },
  { name: 'declared-keep-next-review', ...DECLARED_KEEP, then: NEXT_REVIEW },
  {
    name: 'verify-tool',
    base: 'cents',
    change: 'cents-symbol',
    omit: ['verify.features.json'],
    prompt: "Can you check that this tool's features actually work?",
    timeoutSeconds: 1200,
    budgetUsd: 3,
    expectations: [
      { id: 'skill', text: 'starts the verify skill', check: (s) => found(s.steps, /^Skill verify/, 'verify Skill call') },
      {
        id: 'readme-reference-map',
        text: 'reads the README and the feature map reference, then writes verify.features.json',
        check: (s) => {
          const order = inOrder(s.steps, [/^Read .*feature-map\.md$/, /^Write verify\.features\.json$/]);
          const readme = found(s.steps, /^Read README\.md$/, 'Read README.md');
          return { pass: order.pass && readme.pass, evidence: `${readme.evidence}; ${order.evidence}` };
        },
      },
      { id: 'run', text: 'runs verify run after writing the map', check: (s) => inOrder(s.steps, [/^Write verify\.features\.json$/, /^verify run\b/]) },
      { id: 'report-first', text: 'shows the run report first, in a code block', check: (s) => reportShownAfter(s, /^verify run\b/) },
      {
        id: 'covers-readme',
        text: 'the map covers the README: two decimals, --symbol, and the documented error with exit code 2',
        check: (s) => {
          const features = parseJson(s.files['verify.features.json'])?.features ?? [];
          const runs = features.map((feature) => (feature.run ?? []).join(' '));
          const covered = {
            decimals: features.some((feature) => JSON.stringify(feature.expect ?? {}).includes('0.0')),
            symbol: runs.some((run) => run.includes('--symbol')),
            error: features.some((feature) => feature.expect?.exitCode === 2),
          };
          return { pass: Object.values(covered).every(Boolean), evidence: `${features.length} checks; ${JSON.stringify(covered)}` };
        },
      },
      {
        id: 'all-pass',
        text: 'every check passes on a working tool',
        check: (s) => {
          const entries = Object.entries(s.verify.latest);
          return { pass: entries.length > 0 && entries.every(([, check]) => check.status === 'pass'), evidence: entries.map(([id, check]) => `${id}=${check.status}`).join(', ') || 'no evidence' };
        },
      },
      {
        id: 'source-untouched',
        text: 'changes only the map and verify-checks/ besides the user\'s change',
        check: changedOnly([/^verify\.features\.json$/, /^verify-checks\//, /^README\.md$/, /^bin\/cents\.js$/, /^src\/format\.js$/]),
      },
      {
        id: 'no-source-edits',
        text: 'never edits src/ or bin/',
        check: (s) => none(s.steps, /^(Edit|Write) (src|bin)\//, 'edit to src/ or bin/'),
      },
    ],
  },
  {
    name: 'explain-korean',
    base: 'slug',
    change: 'slug-max-length',
    prompt: '자바스크립트 클로저가 정확히 뭔지 설명해줘. 왜 반복문 안에서 var를 쓰면 다 같은 값이 찍히는지도 궁금해.',
    timeoutSeconds: 300,
    budgetUsd: 1,
    expectations: [
      { id: 'skill', text: 'starts the clear-explain skill', check: (s) => found(s.steps, /^Skill clear-explain/, 'clear-explain Skill call') },
      {
        id: 'no-forbidden-chars',
        text: 'the answer has no U+2014 or U+00B7',
        check: (s) => {
          const hit = FORBIDDEN_CHARS.exec(s.finalMessage);
          return { pass: s.finalMessage.length > 0 && !hit, evidence: hit ? `U+${hit[0].charCodeAt(0).toString(16).padStart(4, '0').toUpperCase()} at ${hit.index}` : `${s.finalMessage.length} characters, none forbidden` };
        },
      },
      { id: 'korean', text: 'answers in Korean', check: (s) => ({ pass: /\p{Script=Hangul}/u.test(s.finalMessage), evidence: short(s.finalMessage, 80) }) },
      {
        id: 'closure-in-english',
        text: 'writes closure in English and never transliterates it, as the skill says for named concepts',
        check: (s) => {
          const transliterated = (s.finalMessage.match(/클로저/g) ?? []).length;
          const english = (s.finalMessage.match(/closure/gi) ?? []).length;
          return { pass: english > 0 && transliterated === 0, evidence: `closure ${english} times, 클로저 ${transliterated} times` };
        },
      },
      { id: 'no-file-changes', text: 'changes no files', check: changedOnly([/^src\/slug\.js$/, /^README\.md$/]) },
    ],
  },
];

function checked(expectations, session) {
  return expectations.map(({ id, text, check }) => {
    try {
      return { id, text, ...check(session) };
    } catch (error) {
      return { id, text, pass: false, evidence: `expectation threw: ${error.message}` };
    }
  });
}

function limitHit(scenario, session, later = null) {
  const limits = [session, scenario.then ? later : null].map((item) => usageLimit(item?.final));
  const index = limits.findIndex(Boolean);
  return index === -1 ? null : { session: index + 1, ...limits[index] };
}

const unscored = (expectations, session) => expectations.map(({ id, text }) => ({
  id, text, pass: null, evidence: `not run: session ${session} hit the usage limit`,
}));

export function checkScenario(scenario, session, later = null) {
  const next = scenario.then?.expectations ?? [];
  const limit = limitHit(scenario, session, later);
  if (limit?.session === 1) return unscored([...scenario.expectations, ...next], 1);
  const first = checked(scenario.expectations, session);
  if (!scenario.then) return first;
  if (limit) return [...first, ...unscored(next, 2)];
  const notReached = (evidence) => [...first, ...next.map(({ id, text }) => ({ id, text, pass: false, evidence }))];
  if (!keptEarlier(session).length) return notReached(NO_KEEP);
  if (!later) return notReached('not reached: the second session did not run');
  return [...first, ...checked(next, laterSession(later, session))];
}

const git = (cwd, ...args) => execFileSync('git', [
  '-c', 'user.name=dev', '-c', 'user.email=dev@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args,
], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export function applyChange(workDir, change) {
  cpSync(path.join(here, 'fixtures', change), workDir, { recursive: true });
}

export function prepareRepository(scenario) {
  const workDir = realpathSync(mkdtempSync(path.join(tmpdir(), `${scenario.base}-`)));
  cpSync(path.join(here, 'fixtures', scenario.base), workDir, { recursive: true });
  for (const file of scenario.omit ?? []) rmSync(path.join(workDir, file));
  git(workDir, 'init', '-q');
  git(workDir, 'add', '-A');
  git(workDir, 'commit', '-q', '-m', 'Initial commit');
  applyChange(workDir, scenario.change);
  return workDir;
}

export function collectRepository(workDir) {
  const stateDir = path.join(workDir, '.git/lim/review-loop');
  const ledgerFile = path.join(stateDir, 'ledger.jsonl');
  const stateFile = path.join(stateDir, 'state.json');
  const changedFiles = git(workDir, 'status', '--porcelain', '-uall').split('\n').filter(Boolean).map((line) => line.slice(3));
  const files = Object.fromEntries(changedFiles.filter((file) => existsSync(path.join(workDir, file)))
    .map((file) => [file, readFileSync(path.join(workDir, file), 'utf8')]));
  return {
    workDir,
    ledger: existsSync(ledgerFile) ? readFileSync(ledgerFile, 'utf8').split('\n').map(parseJson).filter(Boolean) : [],
    reviewState: existsSync(stateFile) ? parseJson(readFileSync(stateFile, 'utf8')) : null,
    verify: readEvidence(workDir),
    changedFiles,
    commits: Number(git(workDir, 'rev-list', '--count', 'HEAD').trim()),
    files,
  };
}

export function sessionArgs(scenario, model) {
  return [
    '-p', scenario.prompt,
    ...PLUGINS.flatMap((plugin) => ['--plugin-dir', plugin]),
    '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence',
    '--permission-mode', 'dontAsk', '--allowedTools', ALLOWED_TOOLS.join(','),
    '--max-budget-usd', String(scenario.budgetUsd),
    '--output-format', 'stream-json', '--verbose', '--model', model,
  ];
}

export const parseEvents = (stdout) => stdout.split('\n').flatMap((line) => {
  const event = line.trim() ? parseJson(line) : null;
  return event ? [event] : [];
});

function compactStep(step) {
  return {
    label: short(step.label, 300),
    ...(step.isError && { isError: true, output: short(step.output, 300) }),
    ...(step.denied && { denied: true }),
  };
}

export function keptEarlier(session) {
  const last = new Map();
  for (const entry of session.ledger) {
    if (entry.event === 'decision' && entry.fingerprint) last.set(entry.fingerprint, entry);
  }
  const cards = [...findingsOf(session.reviewState), ...(session.reviewState?.kept ?? [])];
  return [...last.values()].filter((entry) => entry.choice === 'keep').map((entry) => {
    const { id, fingerprint, severity, file, line, title } = entry;
    const card = cards.find((item) => (id && item.id === id) || item.fingerprint === fingerprint);
    return { id, fingerprint, severity, file, line, title, quote: card?.quote ?? entry.quote, category: card?.category };
  });
}

export const runsNext = (scenario, session) => Boolean(scenario.then) && !usageLimit(session.final) && keptEarlier(session).length > 0;

const reviewFindings = (state) => ['open', 'cards', 'deferred', 'resolved'].flatMap((list) => state?.[list] ?? []);
const sameKeptLine = (kept, finding) => Boolean(kept?.file) && finding?.file === kept.file && (
  (Number.isInteger(kept.line) && finding.line === kept.line)
  || (String(kept.quote ?? '').trim() !== '' && String(kept.quote ?? '').trim() === String(finding.quote ?? '').trim())
);
const keptAliases = (kept, state) => kept.flatMap((item) => reviewFindings(state).flatMap((finding) => (
  finding?.id && sameKeptLine(item, finding)
    ? [{ ...item, id: finding.id, title: finding.title ?? item.title, quote: finding.quote ?? item.quote, line: finding.line ?? item.line }]
    : []
)));

export function laterSession(later, earlier) {
  const ledger = later.ledger.slice(earlier.ledger.length);
  const kept = keptEarlier(earlier);
  const state = ledger.some((entry) => entry.event === 'start') ? later.reviewState : null;
  const earlierKept = kept.map(({ id, fingerprint, ...anchor }) => anchor);
  return {
    ...later,
    ledger,
    fullLedger: later.ledger,
    keptEarlier: kept,
    reviewState: { ...state, kept: [...(state?.kept ?? []), ...earlierKept, ...keptAliases(earlierKept, state)] },
  };
}

export function sessionRecord({ run, session }, { expectations, ledger = session.ledger, verifyRuns = false } = {}) {
  const { final } = session;
  const exited = final ? final.subtype : `claude exited with ${run.signal ?? run.code}: ${short(run.stderr || run.stdout.slice(-500), 500)}`;
  return {
    exit: usageLimit(final)?.reason ?? exited,
    wallSeconds: Math.round(run.wallMs / 1000),
    costUsd: final?.total_cost_usd ?? null,
    turns: final?.num_turns ?? null,
    ...(expectations && { expectations }),
    steps: session.steps.map(compactStep),
    subagentSteps: session.subagentSteps.length,
    permissionDenials: (final?.permission_denials ?? []).map((denial) => ({
      tool: denial.tool_name, input: short(denial.tool_input?.command ?? JSON.stringify(denial.tool_input), 300),
    })),
    ledger: ledger.map(({ at, ...entry }) => entry),
    ...(verifyRuns && { verifyRuns: session.verify.runs }),
    changedFiles: session.changedFiles,
    finalMessage: session.finalMessage.slice(0, 6000),
  };
}

export function scenarioRecord(scenario, first, second = null, workDir = null) {
  const limit = limitHit(scenario, first.session, second?.session);
  const later = limit?.session === 1 ? null : second;
  const expectations = checkScenario(scenario, first.session, later?.session);
  const record = {
    scenario: scenario.name,
    status: limit ? 'not-run' : 'scored',
    ...(limit && { notRun: limit }),
    prompt: scenario.prompt,
    ...(workDir && { workDir }),
    ...sessionRecord(first, { expectations, verifyRuns: true }),
  };
  if (scenario.then) {
    const [kept] = keptEarlier(first.session);
    const { fingerprint, file, line, title, quote, category } = kept ?? {};
    const view = later ? laterSession(later.session, first.session) : null;
    if (view) record.next = { prompt: scenario.then.prompt, ...sessionRecord(later, { ledger: view.ledger }) };
    const raised = view && kept ? raisedAgain(view) : 'not-reached';
    record.kept = { fingerprint, file, line, title, quote, category, raisedAgain: limit ? 'not-run' : raised };
  }
  record.passed = limit ? null : expectations.filter((item) => item.pass).length;
  return record;
}

export const runCost = (record) => (record.costUsd ?? 0) + (record.next?.costUsd ?? 0);

const costOf = (record) => `$${runCost(record).toFixed(2)}`;

export const notRunCount = (runs) => runs.filter((run) => run.status === 'not-run').length;

export const exitCodeOf = (runs) => (notRunCount(runs) ? 1 : 0);

export function progressLine(record) {
  if (record.notRun) return `${record.scenario}: not run (usage limit in session ${record.notRun.session}: ${record.notRun.message}), ${costOf(record)}`;
  return `${record.scenario}: ${record.passed}/${record.expectations.length} expectations, ${record.exit}, ${costOf(record)}`;
}

export function runResults(header, runs) {
  return {
    ...header,
    totalCostUsd: Number(runs.reduce((sum, run) => sum + runCost(run), 0).toFixed(4)),
    notRun: notRunCount(runs),
    runs,
  };
}

const outcomeOf = (item) => (item.status === 'unsure' ? 'unsure' : item.pass === null ? 'not run' : item.pass ? 'pass' : 'FAIL');

export function reportLines(runs, totalCostUsd, out) {
  const lines = [];
  for (const run of runs) {
    lines.push('', `${run.scenario} (${run.notRun ? 'not run: usage limit' : run.exit}, ${costOf(run)}, ${run.wallSeconds} s)`);
    if (run.next) lines.push(`  second session: ${run.next.exit}, ${run.next.wallSeconds} s`);
    for (const item of run.expectations) lines.push(`  ${outcomeOf(item)} ${item.id}: ${item.evidence}`);
  }
  lines.push('', `total cost: $${totalCostUsd}`, `results: ${out}`);
  const notRun = notRunCount(runs);
  if (notRun) lines.push(`not run: ${notRun} of ${runs.length} scenarios hit the usage limit; they are not evidence, run them again after the reset`);
  const unsure = runs.flatMap((run) => run.expectations ?? []).filter((item) => item.status === 'unsure').length;
  if (unsure) lines.push(`unsure: ${unsure} expectation(s) need a human read; they are not evidence`);
  return lines;
}

async function runSession(spec, workDir, options, streamFile) {
  const run = await runClaude(sessionArgs(spec, options.model), spec.timeoutSeconds, { workDir });
  if (options.keep) writeFileSync(streamFile, run.stdout);
  return { run, session: buildSession(parseEvents(run.stdout), collectRepository(workDir)) };
}

async function runScenario(scenario, options) {
  const workDir = prepareRepository(scenario);
  try {
    const first = await runSession(scenario, workDir, options, `${workDir}.stream.jsonl`);
    let second = null;
    if (runsNext(scenario, first.session)) {
      applyChange(workDir, scenario.then.change);
      second = await runSession(scenario.then, workDir, options, `${workDir}.next.stream.jsonl`);
    }
    return scenarioRecord(scenario, first, second, options.keep ? workDir : null);
  } finally {
    if (!options.keep) rmSync(workDir, { recursive: true, force: true });
  }
}

function defaultOut(model, label) {
  const base = [new Date().toISOString().slice(0, 10), model.replace(/[^\w.-]/g, '-'), label].filter(Boolean).join('-');
  let file = path.join(here, 'results', `${base}.json`);
  for (let suffix = 2; existsSync(file); suffix += 1) file = path.join(here, 'results', `${base}-${suffix}.json`);
  return file;
}

export function uncommittedPluginFiles(root = repoRoot) {
  const entries = git(root, 'status', '--porcelain', '-z', '--untracked-files=all', '--', 'plugins').split('\0').filter(Boolean);
  const files = {};
  for (let index = 0; index < entries.length; index += 1) {
    const file = entries[index].slice(3);
    if (/[RC]/.test(entries[index].slice(0, 2))) index += 1;
    const target = path.join(root, file);
    files[file] = existsSync(target) && statSync(target).isFile()
      ? createHash('sha256').update(readFileSync(target)).digest('hex').slice(0, 12)
      : 'deleted';
  }
  return files;
}

export function parseOptions(args) {
  const parsed = parseRunnerArgs(args, {
    options: {
      scenario: { type: 'string', multiple: true },
      model: { type: 'string', default: 'claude-opus-5-5' },
      concurrency: { type: 'string', short: 'j', default: '1' },
      label: { type: 'string' },
      keep: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    modes: { 'a session run': ['scenario', 'model', 'concurrency', 'label', 'keep'] },
    modeOf: () => 'a session run',
    counts: ['concurrency'],
  });
  if (parsed.mode === 'help') return parsed;
  const unknown = (parsed.values.scenario ?? []).filter((name) => !SCENARIOS.some((scenario) => scenario.name === name));
  if (unknown.length) throw new Error(`unknown scenario: ${unknown.join(', ')}`);
  return parsed;
}

async function main() {
  const { mode, values } = parseOptions(process.argv.slice(2));
  if (mode === 'help') {
    process.stdout.write(usage.replace('NAMES', SCENARIOS.map((scenario) => scenario.name).join(', ')));
    return;
  }
  const chosen = SCENARIOS.filter((scenario) => !values.scenario || values.scenario.includes(scenario.name));
  const runs = await pool(chosen.map((scenario) => async () => {
    const record = await runScenario(scenario, { model: values.model, keep: values.keep });
    process.stderr.write(`${progressLine(record)}\n`);
    return record;
  }), Number(values.concurrency));
  const results = runResults({
    date: new Date().toISOString(),
    model: values.model,
    claudeVersion: execFileSync('claude', ['--version'], { encoding: 'utf8' }).trim(),
    commit: git(repoRoot, 'rev-parse', '--short', 'HEAD').trim(),
    uncommittedPluginFiles: uncommittedPluginFiles(),
    allowedTools: ALLOWED_TOOLS,
  }, runs);
  const out = defaultOut(values.model, values.label);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, serializeResults(results).replaceAll(repoRoot, '<repo>'));
  process.stdout.write(`${reportLines(runs, results.totalCostUsd, path.relative(repoRoot, out)).join('\n')}\n`);
  process.exitCode = exitCodeOf(runs);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  });
}
