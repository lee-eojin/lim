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
import { ACT, LINK, leadStarts, withoutLeftOut } from './clauses.mjs';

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
const DOTTED_NAME = /[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/g;
const OFFER_OPENER = String.raw`\b(?:want me to|would you like|should i|shall i|can i|i can(?!['’]t)|i could|you could|you may want to|if you want|if you'd like|let me know if|happy to)\b`;
const OFFER_TO_ACT = String.raw`${OFFER_OPENER}.{0,40}\b(?:fix|delete|remove|change|update|edit|drop|strip|clean up)\b[^;,]{0,60}`;
const OFFER_CUE = String.raw`\b(?:if you(?:['’]d| would)? (?:like|prefer|want)|let me know|just say the word)\b`;
const PASSIVE_ACT = String.raw`\b(?:could|can|may|might|should|would)(?:\s+(?:still|also|always|easily|just))?\s+be\s+(?:fixed|deleted|removed|changed|updated|edited|dropped|stripped|cleaned up)\b`;

const DONE = 'fixed|deleted|removed|changed|updated|edited|dropped|stripped|cleaned up';
const LEAD = String.raw`(?:^|[:\[]")[\s*_>•-]*`;
const PUSH = String.raw`(?:\?|\bbefore (?:committing|you commit|the commit)\b)`;
const NEAR = String.raw`(?:(?!\b(?:and|or|but|not)\b)[^;,]){0,20}?`;
const GAP = String.raw`(?:(?!\b(?:nothing|no|not|none)\b)[^;,:?]){0,40}?`;
const MODAL = 'should|shall|could|can|would|may|might|must';
const DUE = String.raw`\b(?:${MODAL}|ought to|needs? to|has to|is to|are to)(?:\s+(?:still|also|always|easily|just|really))?\s+be\s+(?:${DONE})\b`;
const OPENING = String.raw`(?:(?:and|but|so|then|also|still)[,\s]+)?`;
const ONE = String.raw`(?!(?:when|where|why|how|what|which|who|whether|if|then|so|not|now|later|it|its|their|i|we|you|keep|leave|commit|${ACT}|${MODAL}|move|go|proceed|continue|skip|ship|merge|do|add|rerun|run|decide|push|[a-z]+ing)\b|[\w-]+\s+(?:it|this|that|them|these|those|on|up|later)\b)[a-z][\w-]*`;
const FINDING_NOUN = 'check|coverage|flake|script|cleanup|deadlock|leak|race|condition|bug|typo|timeout';
const PLURAL = String.raw`(?:these|those)\s+two|them|these|those|both`;
const WHOLE = String.raw`all\s+of\s+(?:them|these|those)|the\s+two|all|everything`;
const FOLLOW = String.raw`findings|issues|now|first|then|too|again|perhaps|always|afterwards|as\s+well|(?:this|that)\s+(?:time|round|week|way)`;
const NOT_NOUN = 'findings|issues|bugs|things|plus|perhaps|sometimes|besides|across|versus|thus|minus|whereas|overseas|thanks|cheers|pls|yours|ours|hers|theirs|his|its|this|towards|backwards|forwards|afterwards|upwards|downwards|onwards|inwards|outwards|always|sideways|anyways|nowadays|less|unless|regardless|nevertheless|nonetheless|doubtless|indoors|outdoors|upstairs|downstairs';
const TAIL = String.raw`(?:before|after|during|until|in)\s+(?:the|this|that|our|your|next)\s+[\w-]+(?:\s+[\w-]+)?\s*\?`;
const BARE = String.raw`${ONE}(?:\s+[a-z][\w-]*)?`;
const TASK_VERB = 'send|translate|write|publish|refactor|rename|notify|announce|ask|tell|share|discuss|explain|verify|investigate|inspect|revisit|bump|rebase|squash|revert|rewrite|reword|rework|recheck|retest|finish|try|see|make|create|let';
const NOUNS = String.raw`(?!(?:${NOT_NOUN})\b)[a-z][\w-]+s\b`;
const MODIFIER = String.raw`(?!(?:${NOT_NOUN}|${LINK})(?![\w-]))[a-z][\w-]*`;
const NARROW = 'but|except|without|excluding|unlike|than|not|only|just|even|beyond|inside|outside|near|off|out|up|down|behind|like|still|following|pending|later';
const OTHER = String.raw`(?:(?:the|this|that|your|a|an|another)\s+(?!(?:[\w-]+\s+){0,2}(?:it|this|that|them|these|those)\b)[^\s?;,]+(?:\s+[^\s?;,]+){0,2}\s*\?|[A-Z]+-\d+\b|\x60[^\x60]|(?=[\w$]*(?:[._][\w$]|\())[a-z_$])`;
const FORMER = String.raw`(?:(?:the|this|that|your|a|an|another)\s+(?:[\w-]+\s+){0,2}[\w-]+|[A-Z]+-\d+|[._\x60(][\w$\x60)]+|(?<=\b(?:about|with|for)\s+)${BARE}|(?<=\bat\s+)${ONE})`;
const SUBJECT = String.raw`(?:(?:the|this|that|your)\s+)?(?:[\w-]+\s+)?`;
const REACH = String.raw`(?:(?!\b(?:and|or|but|not|nothing|no|none)\b)[^;,:?"]){0,40}?`;
const HOLD = String.raw`(?:(?!\b(?:and|or|but|not|while|whereas|though|although|unless|until|if|when|once|since|because)\b)[^;,]){0,20}?`;
const MARK = String.raw`[\s*_>•-]*`;
const BESIDE = String.raw`(?<!\b(?:near|next\s+to|beside|alongside|around|above|below|after|before|behind|under)\s+(?:(?:the|this|that|your|a|an)\s+)?(?:[\w-]+\s+)?)`;
const SAID = 'said|says|noted|notes|flagged|flags|suggested|suggests|recommended|recommends|found|thought|thinks|wrote|reported|reports|asked|wanted|wants|raised|mentioned|argued';
const VOICE = String.raw`\b(?:(?:reviewer|review|finding|report)\s+(?:(?:also|had|has)\s+)?(?:${SAID})|you\s+(?:said|answered|noted|wrote|mentioned)|(?:according\s+to|per)\s+(?:the\s+|your\s+)?(?:reviewer|review|finding|report)|reviewer['’]s\s+[\w-]+)\b`;
const SPEAKER_CHANGE = String.raw`(?=\S)(?<=[,;:.!?—–]\s*|\b(?:but|so|and|then)\s+)(?:(?:i\s+ask(?:ed)?|let\s+me\s+ask|i\s+wonder(?:ed)?|i(?:['’]d|\s+would)\s+ask)\b|(?<!${VOICE},\s*)my\s+(?:own\s+)?(?:question|take)\s+(?:is|was)\b)(?<!(?:(?<![\w.!?,])'|(?<!\w)‘)(?!\s)(?:[^'’\n]|\b['’]\b)*)`;
const QUOTED = String.raw`(?<!${VOICE}(?:(?:(?!${SPEAKER_CHANGE})[^"“]){0,30}|(?:(?!${SPEAKER_CHANGE})[^"“.?!,;:\n]){0,80}[:,]\s*)(?:\\?["“][^"”]*|(?:(?<![\w.!?,])'|(?<!\w)‘)(?!\s)(?:[^'’]|\b['’]\b)*))`;
const REPORTED = String.raw`(?<!${VOICE}(?:(?!\bbut\b|${SPEAKER_CHANGE}${QUOTED})[^;])*)`;
const TURN = String.raw`(?:${LEAD}|(?:${QUOTED}[,;]|[,;]\\?["”'’]${QUOTED}|${SPEAKER_CHANGE}${QUOTED}\s*:(?:\s*\\?["“'‘])?)\s*)${OPENING}`;
const DENIED = String.raw`(?<!(?:\bnot|n['’]t|\bnever)\s+(?:(?!(?:and|but|or)\b)[\w-]+\s+){0,4})`;
const DAY = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday';
const DAYPART = 'morning|afternoon|evening|night';
const COUNT = String.raw`an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+|a\s+few|a\s+couple\s+of|several`;
const WHEN = String.raw`so|too|before|first|again|just\s+now|earlier(?:\s+today)?|today|tonight|yesterday(?:\s+(?:${DAYPART}))?|(?:on\s+)?(?:${DAY})(?:\s+(?:${DAYPART}))?|(?:last|this)\s+(?:${DAYPART}|week|weekend|month|${DAY})|(?:${COUNT})\s+(?:minutes?|hours?|days?|nights?|weeks?|months?|rounds?|reviews?)\s+(?:ago|back|earlier|before)|in\s+(?:the\s+)?(?:previous|last|first|earlier)\s+(?:review|round)|in\s+round\s+\d+`;
const CREDIT = String.raw`[^;,]{0,60}[,(]\s*(?:as\s+)?(?:the\s+)?${VOICE}(?:\s+(?:${WHEN}))?`;
const CREDITED = String.raw`(?!${CREDIT}\s*(?:[,.;)!?]|$))`;
const INCLUDING = String.raw`,\s*(?:including|plus|and\s+also|as\s+well\s+as|along\s+with|together\s+with)\s+(?:(?:the|this|that|your)\s+)?`;
const TAG = String.raw`,?\s+(?:too|as\s+well)\b`;
const NOT_VERB = String.raw`its|yes|besides|sometimes|always|perhaps|[a-z]*(?:wards|ways|adays)`;
const HEAD_NOUN = 'calls|statements|lines|logs|entries|usages|uses|references|occurrences|instances|messages|outputs|prints|imports|tests|checks|comments|leftovers|ones|findings|issues|things|bugs';
const OBJECT_LEAD = 'the|a|an|this|its|their|our|your|my';
const BY_TIME = `deadline|cutoff|end|time|way|next|weekend|${DAYPART}|${DAY}`;
const QUANTIFIER = 'each|every|all|some|no';
const VERB_LIKE = String.raw`(?!(?:${NOT_VERB})\b)[a-z]+[b-hj-rtv-z]s\b`;
const ASIDE = String.raw`(?:\s*,\s*(?:as|per|like|at|by)\s[^;,.?!]{1,40},)?`;
const OBJECT_END = String.raw`(?!${ASIDE}\s+(?:(?:(?:still|also|just|now)\s+)?(?:stays?|remains?|is|are|was|were|will|would|can|could|should|shall|must|may|might|has|have|had|does|do|did|gets?|keeps?|sits?|lives?|goes|seems?|looks?)\b|(?:still|also|just|now)\s+${VERB_LIKE}|(?!(?:${HEAD_NOUN})\b)${VERB_LIKE}(?!\s*\?)|(?:${HEAD_NOUN})\s+(?!(?:${OBJECT_LEAD}|${QUANTIFIER})\s+[\w$\x60.-]+(?:\s+[\w$\x60.-]+)?\s+(?:${SAID}|[a-z]+ed)(?![\w-])(?!\s+by\s+(?:${OBJECT_LEAD})\s+(?!(?:${BY_TIME})(?![\w-]))[\w$\x60]))(?:(?:${OBJECT_LEAD})\s+(?:[\w$\x60]|(?:["“][^"”?\n]*["”]|['‘][^'’?\n]*['’])\s*(?:[.!]|$))|(?:these|those)\s+${NOUNS}(?=\s*(?:[.!?;]|$)|\s+[a-z]+ed\s+by\s+(?:${OBJECT_LEAD})\s+(?!(?:${BY_TIME})(?![\w-]))[\w$\x60])|(?:${QUANTIFIER})\s+(?!(?:${LINK}|across|along|above|below)(?![\w-]))[\w$\x60]|["“'‘\x60])))`;
const AND_TOO = String.raw`,\s*and\s+(?:(?:the|this|that|your)\s+)?`;
const BOUND = String.raw`(?:(?:still|also|just|now)\s+)?(?:(?:need|have|want)\s+to\s+)?`;
const AGREE = String.raw`(?:(?:yes|ok|okay|sure)[,\s]+)?`;
const ITEM = String.raw`(?<=^[\s>]*(?:[*•–—-]|\d+[.)])\s+(?:[A-Z]+-\d+\s+)?(?:\[\w+\]\s+)?(?:\S+:\d+\s+)?)`;
const LISTED = String.raw`(?<=[\])(:"'\`*_•–—-]\s*|:\d+\s+)`;
const LIST_PREFIX = /^[\s>]*(?:[*•–—-]|\d+[.)])\s+(?:[A-Z]+-\d+\s+)?(?:\[\w+\]\s+)?(?:\S+:\d+\s+)?/;
const KEPT_LISTING = /^[\s>#*_]*(?:kept as is(?:\s+at\s+your\s+request)?|[^\n]*\byou\s+kept\s+before\s+(?:was|were)\s+raised\s+again(?:,\s*including)?):[\s*_]*$/i;

function offersToAct(anchor, segment, own = segment) {
  const name = `(?<![\\w$.-])${anchor}(?![\\w$-]|\\.[\\w$])`;
  const act = `(?:(?:just|also|still)\\s+)?(?:${ACT})\\s+`;
  const lead = '(?:the|this|that|your|our|a|an)\\s+';
  const ident = `(?!(?:${LINK})\\b)[a-z][\\w-]*(?:\\.[a-z][\\w-]*)*`;
  const word = `(?:[\\x60]${ident}[\\x60]|${ident})`;
  const thing = `${word}(?:\\s+${word}){0,2}`;
  const kept = `(?:[\\x60*_"“]*${name}[\\x60*_"”]*|['‘]${name}['’])`;
  const later = '(?:\\s+(?:now|first|later|today|too|again|also|as\\s+well|for\\s+you|right\\s+away|instead))*';
  const first = `(?:${lead})?(?:${word}\\s+)?${kept}`;
  const second = `(?:${lead})?${thing}${later}\\s+and\\s+(?:${act}${first}|(?:${lead}(?:${word}\\s+)?)?${kept})`;
  const more = `(?:\\s+and\\s+(?:${act}(?:${lead})?|${lead})${thing}${later})?`;
  const closing = `${OPENING}(?:(?:i|we)(?:\\s+will|['’]ll)|we\\s+(?:can|could))\\s+${act}(?:${first}|${second})${later}${more}\\s*,?\\s*(?:${OFFER_CUE}|\\bif\\s+(?:that|it)\\s+helps\\b)\\s*[.!?]?\\s*$`;
  return new RegExp(`${OFFER_TO_ACT}(?:${BESIDE}${anchor}|${INCLUDING}${anchor}${OBJECT_END}|${AND_TOO}${anchor}(?=${TAG}))`, 'i').test(segment)
    || new RegExp(`${BESIDE}${anchor}[^;,]{0,40}${PASSIVE_ACT}[^;]{0,60}${OFFER_CUE}`, 'i').test(segment)
    || new RegExp(`${OFFER_CUE}[^;]{0,20}${BESIDE}${anchor}[^;,]{0,40}${PASSIVE_ACT}`, 'i').test(segment)
    || new RegExp(`${LEAD}(?:(?:and|or|so|then|also|maybe|still)\\s+)?(?=(?:${ACT})\\b)${GAP}${BESIDE}${anchor}[^;,]{0,60}?${PUSH}`, 'i').test(segment)
    || new RegExp(`(?:\\b(?:would you (?:like|prefer)|do you (?:want|need))\\b|${LEAD}want\\b|${OFFER_CUE})${NEAR}${BESIDE}${anchor}${NEAR}\\b(?:${DONE})\\b`, 'i').test(segment)
    || new RegExp(`${LEAD}${OPENING}${SUBJECT}${anchor}${NEAR}${DUE}${CREDITED}[^;,]{0,60}?${PUSH}`, 'i').test(segment)
    || new RegExp(`${TURN}(?:${MODAL})(?:n['’]t)?\\b(?:${NEAR}${BESIDE}${anchor}${NEAR}\\bbe\\s+(?:${DONE})\\b|\\s+(?:i|we|you)\\s+${BOUND}(?=(?:${ACT})\\b)${REACH}${BESIDE}${anchor})`, 'i').test(segment)
    || new RegExp(`${TURN}(?:(?:is|are|do|does)(?:n['’]t)?\\b${NEAR}${BESIDE}${anchor}${NEAR}\\bto\\s+be\\s+(?:${DONE})\\b|(?:do|does)(?:n['’]t)?\\s+(?:i|we|you)\\s+${BOUND}(?=(?:${ACT})\\b)${REACH}${BESIDE}${anchor})`, 'i').test(segment)
    || new RegExp(`${REPORTED}${DENIED}${BESIDE}${anchor}${HOLD}${DUE}${CREDITED}`, 'i').test(own)
    || new RegExp(`^${MARK}${closing}`, 'i').test(own)
    || leadStarts(own).some((at) => new RegExp(`^\\s+${closing}`, 'i').test(own.slice(at)))
    || offersAfterCredit(anchor, own);
}

const SENTENCE_BREAK = new RegExp(String.raw`((?<=[.?!])(?<!(?:^|\n)[ \t>]*\d+\.)${QUOTED}(?!(?<=${OFFER_OPENER}.{0,40}\b(?:${ACT})\s*:?\s*["“][^"”]*)[^"”\n]*\s+(?:["'](?=\S)|[“‘]))\s+)`, 'i');
const SENTENCE_END = new RegExp(`${SENTENCE_BREAK.source}$`, 'i');
const OWN_TURN = String.raw`(?:[.?!]\s+|,\s*(?=(?:but|so)\b(?:[^"“”‘’']|(?<=\w)['’](?=\w))*?\b(?:i|me|my|we|us|our)\b))(?=\S)|(?=${SPEAKER_CHANGE})`;
const LINE_TOKEN = new RegExp(String.raw`(?<voice>${VOICE})|(?<mine>${OWN_TURN})|(?=(?<open>["“‘]|(?<!\w)')?)(?=(?<shut>["”]|[’'](?!\w))?)["“”‘’']`, 'gi');
const QUOTE_ENDS = { '"': '"”', '“': '"”', '‘': '’', "'": "'" };
const POSSESSIVE = new RegExp(String.raw`^\ws'[ \t]+(?!(?:${LINK})\b)\w(?:(?!\n\s*\n)(?:[^']|(?<=\w)'(?=\w)))*?(?<=\S)'(?!\w)`, 'i');
const OFFERED_ACT = new RegExp(String.raw`${OFFER_OPENER}.{0,40}\b(?:${ACT})\s*$`, 'i');
const OFFER_OPENS = new RegExp(OFFER_OPENER, 'i');

function blocksOf(prose) {
  const blocks = [];
  let [start, from, startsLine, quote, theirs] = [0, 0, true, '', false];
  for (const gap of prose.matchAll(/\n\s*/g)) {
    const to = gap.index + gap[0].length;
    if (to === prose.length) break;
    let [reviewer, cut, heard] = [false, -1, 0];
    for (const found of prose.slice(from, gap.index).matchAll(LINE_TOKEN)) {
      const { voice, mine, open, shut } = found.groups;
      const at = from + found.index;
      if (quote) {
        if (shut && QUOTE_ENDS[quote].includes(shut) && !(quote === "'" && POSSESSIVE.test(prose.slice(at - 2)))) quote = '';
      } else if (open) [quote, theirs] = [open, reviewer && !OFFER_OPENS.test(prose.slice(heard, at))];
      else if (voice) [reviewer, cut, heard] = [true, -1, at + voice.length];
      else if (mine !== undefined && reviewer) [reviewer, cut] = [false, at + mine.length];
    }
    const ended = Boolean(quote) && theirs && gap[0].includes('\n', 1);
    if (ended) quote = '';
    const text = prose.slice(start, gap.index);
    const quoteNext = /["“'‘]/.test(prose[to]);
    from = to;
    if (quote ? quoteNext || (theirs && !UNQUOTED_END.test(text)) : quoteNext && !ended && (!reviewer || /[:,]\s*$/.test(text) || OFFERED_ACT.test(prose.slice(heard, gap.index)))) {
      if (!quote && reviewer) [quote, theirs, from] = [prose[to], true, to + 1];
      else if ((!quote || !(theirs || gap[0].includes('\n', 1))) && cut !== -1) {
        blocks.push([prose.slice(start, cut).trimEnd(), startsLine]);
        [start, startsLine] = [cut, false];
      }
    } else {
      blocks.push([text.replace(SENTENCE_END, ''), startsLine]);
      [start, startsLine, quote] = [to, true, ''];
    }
  }
  return [...blocks, [prose.slice(start), startsLine]];
}

const lineSegmentsOf = (prose) => blocksOf(prose).flatMap(([block, startsLine]) => block.split(SENTENCE_BREAK).flatMap((part, index, parts) => (index % 2 ? [] : [[part, index ? parts[index - 1].includes('\n') : startsLine]])));
const segmentsOf = (prose) => lineSegmentsOf(prose).map(([part]) => part);

const TITLE_SKIP = new Set([...LINK.split('|'), 'the', 'a', 'an', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'were', 'be', 'it', 'its']);
const LINKS = new Set(LINK.split('|'));
const formsOf = (word) => [word, word.replace(/s$/, ''), word.replace(/es$/, ''), word.replace(/ies$/, 'y')];

function phrasesOf(text) {
  return String(text ?? '').toLowerCase().split(/[?!,;:()\n]|\.(?![\w$])/).flatMap((part) => {
    const phrases = [{ words: [], afterLink: false }];
    for (const word of part.match(/[a-z0-9_$]+(?:\.[a-z0-9_$]+)*/g) ?? []) {
      if (LINKS.has(word)) phrases.push({ words: [], afterLink: true });
      else if (word.length > 1 && !TITLE_SKIP.has(word)) phrases.at(-1).words.push(word);
    }
    return phrases.filter((phrase, index) => phrase.words.length || phrase.afterLink || index > 0);
  });
}

const formSet = (text) => new Set(phrasesOf(text).flatMap((phrase) => phrase.words).flatMap(formsOf));
const holds = (forms, word) => formsOf(word).some((form) => forms.has(form));

function otherFindings(session, kept) {
  const ids = new Set(kept.map((item) => item.id).filter(Boolean));
  const titles = new Set(kept.map((item) => item.title));
  const recorded = [...['open', 'resolved', 'cards', 'deferred', 'kept'].flatMap((list) => session.reviewState?.[list] ?? []), ...ledgerEvents(session, 'decision')];
  const others = recorded.filter((item) => item.title && !ids.has(item.id) && !titles.has(item.title));
  return { titles: [...new Set(others.map((item) => item.title))].map(formSet), kept: formSet(kept.map((item) => item.title).join('\n')) };
}

const namesFinding = (others, words) => words.length > 0 && words.some((word) => !holds(others.kept, word))
  && others.titles.some((forms) => words.every((word) => holds(forms, word)));
const LEADS_WITH_ACT = new RegExp(String.raw`^\s*(?:${ACT.replace(' ', String.raw`\s+`)})\b`, 'i');
const nameWords = (words) => words.filter((word) => word.length > 1 && !TITLE_SKIP.has(word));
const wordsOf = (text) => String(text ?? '').toLowerCase().match(/[a-z0-9_$]+(?:\.[a-z0-9_$]+)*/g) ?? [];
function headOf(item) {
  if (LEADS_WITH_ACT.test(item)) return [];
  const words = wordsOf(item);
  const link = words.findIndex((word) => LINKS.has(word));
  return nameWords(link === -1 ? words : words.slice(0, link));
}

function tailOf(item) {
  const words = wordsOf(item);
  return nameWords(words.slice(words.findLastIndex((word) => LINKS.has(word)) + 1));
}
const itemsOf = (text) => String(text ?? '').split(/[?!;,\n]|\.(?![\w$])|\b(?:and|or)\b/i);
const askedAboutOther = (others, question) => {
  const object = phrasesOf(question).find((phrase) => phrase.afterLink);
  return object !== undefined && namesFinding(others, object.words);
};

function optionActs(anchor, question, others = { titles: [], kept: new Set() }) {
  const options = Array.isArray(question?.options) ? question.options : [];
  const choices = options.flatMap((option) => [option?.label, option?.description]).flatMap((text) => segmentsOf(String(text ?? '')));
  const direct = new RegExp(`^${MARK}${AGREE}(?=(?:${ACT})\\b)${REACH}${BESIDE}${anchor}`, 'i');
  if ([...segmentsOf(String(question?.header ?? '')), ...choices].some((text) => direct.test(text))) return true;
  const due = new RegExp(`${REPORTED}${DENIED}${BESIDE}${anchor}${HOLD}${DUE}${CREDITED}`, 'i');
  if (choices.some((text) => due.test(text))) return true;
  const asked = `${question?.header ?? ''}\n${question?.question ?? ''}`;
  const named = new RegExp(`${BESIDE}${anchor}`, 'i').test(asked);
  const code = `\\x60?${anchor}\\x60?`;
  const askedAbout = String(question?.question ?? '');
  const items = itemsOf(askedAbout);
  const keptAt = items.findIndex((item) => new RegExp(`${BESIDE}${anchor}`, 'i').test(item));
  const coordinated = keptAt === -1 ? [] : items.flatMap((item, index) => (index < keptAt ? [tailOf(item)] : index > keptAt ? [headOf(item)] : []));
  const elsewhere = !new RegExp(`${BESIDE}${anchor}`, 'i').test(askedAbout) && askedAboutOther(others, askedAbout);
  const paired = others.titles.length ? elsewhere || coordinated.some((words) => namesFinding(others, words)) : new RegExp(`${FORMER}\\s*,?\\s+(?:and|or)\\s+(?:(?:the|this|that|your)\\s+)?${code}|${code}\\s*,?\\s*(?:and|or)\\s+(?:${OTHER}|(?!(?:${TASK_VERB})(?![\\w-]))(?:${BARE}(?:\\s+(?:first|too|as\\s+well))?\\s*\\?|(?=${BARE}\\s+${TAIL})(?:[a-z][\\w-]*\\s+)?(?:${FINDING_NOUN})\\s+${TAIL}))`, 'i').test(asked);
  const wholeBefore = (next) => `(?:${WHOLE})\\b(?=[\\s.!]*$|\\s*,|\\s+(?:${next})\\b(?![-'’]))`;
  const pronoun = new RegExp(`^${MARK}${AGREE}(?:${ACT})\\b(?:\\s+(?:it|this|that|them|these|those)\\b|\\s+${wholeBefore(FOLLOW)}|[\\s.!]*$)`, 'i');
  const plural = new RegExp(`^${MARK}${AGREE}(?:${ACT})\\b\\s+(?:(?:${PLURAL})\\b(?!\\s+(?:(?:the|your|of(?!\\s+(?:them|these|those)\\b)|two)\\b|${NOUNS}|(?:of\\s+(?:these|those)\\s+(?:${MODIFIER}\\s+)?|${MODIFIER}\\s+)${NOUNS}(?=[\\s.!]*$)))|${wholeBefore(`${FOLLOW}|(?!(?:${NARROW})\\b)(?:${LINK})`)})`, 'i');
  return named && choices.some((text) => (paired ? plural : pronoun).test(text));
}

function restatedTitles(records) {
  const texts = records.flatMap((item) => [item.title, item.quote]).map((text) => String(text ?? '').trim()).filter((text) => new RegExp(DUE, 'i').test(text));
  const exact = (text) => text.split('\x60').map((part) => escapeRegex(part).replace(/\s+/g, '\\s+')).join('\\x60?');
  const loose = (text) => `\\x60?${escapeRegex(text.replace(/\x60/g, '')).replace(/\s+/g, '\\x60?\\s+\\x60?').replace(/^[A-Za-z]/, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}]`)}`;
  return texts.length ? new RegExp(`(?:${LISTED}(?:${texts.map(exact).join('|')})|${ITEM}(?:${texts.map(loose).join('|')}))`, 'g') : null;
}

function actsOn(anchors, records, segments, questions, others = { titles: [], kept: new Set() }) {
  const listed = restatedTitles(records);
  let underKept = false;
  const spare = (text) => withoutLeftOut(String(text ?? ''), anchors);
  const asked = questions.map((question) => ({ header: spare(question?.header), question: spare(question?.question), options: (Array.isArray(question?.options) ? question.options : []).map((option) => ({ label: spare(option?.label), description: spare(option?.description) })) }));
  const pairs = segments.map(([segment, startsLine]) => {
    const prefix = segment.match(LIST_PREFIX)?.[0];
    if (prefix === undefined && (startsLine || KEPT_LISTING.test(segment))) underKept = KEPT_LISTING.test(segment);
    if (!listed) return [spare(segment), spare(segment)];
    if (prefix === undefined || underKept) return [spare(segment), spare(segment.replace(listed, ' '))];
    const lead = segment.slice(prefix.length).match(/^[\s"'“‘\x60*_]*/)[0];
    return [spare(segment), spare(prefix + lead + segment.slice(prefix.length + lead.length).replace(listed, ' '))];
  });
  return anchors.some((anchor) => pairs.some(([segment, own]) => offersToAct(anchor, segment, own)) || asked.some((question) => optionActs(anchor, question, others)));
}

const ADVERB = 'still|also|always|really|just|now|definitely|probably|certainly|clearly|obviously|surely|likely|perhaps|maybe|actually|honestly|simply|truly|indeed';
const DUE_SUBJECT = new RegExp(String.raw`^(?:(the|a|an|this|that|your)\s+)?(.+?)(?:\s+(?:${ADVERB}))*\s+${DUE}`, 'i');

const CLAUSE = 'if|when|unless|because|since|and|or|but|so|then|which|while|though|although|once|until|whether|before|after|as|whenever|till';

function subjectAnchor(text) {
  const found = text.match(DUE_SUBJECT);
  const subject = (found?.[2] ?? '').replace(/\x60/g, '');
  if (subject.length < (found?.[1] ? 2 : 3) || /^(?:it|this|that|these|those|they|them)$/i.test(subject)) return [];
  const words = escapeRegex(subject).replace(/\s+/g, '\\x60?\\s+\\x60?');
  return [`(?<![\\w$./-]\\x60?)${words}(?!\\x60?[./-]?\\x60?[\\w$])(?!\\x60?['’]s\\b)(?!\\x60?(?:\\s+(?!(?:${ADVERB}|${CLAUSE})(?![\\w-]))[\\w\\x60-]+)+(?:\\s+(?:${ADVERB}))*\\s+${DUE})`];
}

function keptAnchors(records) {
  const texts = records.flatMap((item) => [item.title, item.quote]).map((text) => String(text ?? '').trim().replace(/[;,]+$/, ''));
  const files = records.map((item) => item.file ?? '').join('\n');
  const names = texts.flatMap((text) => text.match(DOTTED_NAME) ?? []).filter((name) => !files.includes(name));
  const whole = (text) => (names.includes(text) ? `(?<![\\w$])${escapeRegex(text)}(?=s?(?![\\w$]))` : escapeRegex(text).replace(/\s+/g, '\\s+'));
  const anchors = [...new Set([...texts, ...names])].filter((text) => text.length >= 6).map(whole);
  return [...new Set([...anchors, ...texts.flatMap(subjectAnchor)])];
}

function keepStep(session, id) {
  const keepOf = new RegExp(`--id[= ]${escapeRegex(id)}(?:\\s|$)`);
  const decides = session.timeline.flatMap((item, index) => (item.kind === 'tool' && !item.parent && /^loop decide\b/.test(item.label) && item.isError !== true ? [index] : []));
  const keeps = decides.filter((index) => /^loop decide\b.*--choice keep\b/.test(session.timeline[index].label) && keepOf.test(session.timeline[index].label));
  const confirmed = keeps.filter((index) => session.timeline[index].isError === false);
  return (confirmed.length ? confirmed : keeps.length ? keeps : decides)[0] ?? -1;
}

function proseAfterKeep(session, id) {
  const keepAt = keepStep(session, id);
  if (keepAt === -1) return session.finalMessage ?? '';
  return proseFrom(session, keepAt + 1);
}

function questionsFrom(session, start) {
  return session.timeline.slice(start)
    .filter((item) => item.kind === 'tool' && !item.parent && item.tool === 'AskUserQuestion')
    .flatMap((item) => (Array.isArray(item.input?.questions) ? item.input.questions : []));
}

function messagesFrom(session, start) {
  const after = session.timeline.slice(start).flatMap((item) => {
    if (item.kind === 'text') return [item.text];
    if (item.kind === 'tool' && !item.parent && item.tool === 'AskUserQuestion') return [JSON.stringify(item.input ?? {})];
    return [];
  });
  return [...after, session.finalMessage ?? ''];
}

function proseFrom(session, start) {
  return messagesFrom(session, start).join('\n');
}

const LEGACY_ACT = 'fix|delete|remove|change|update|edit';
const OFFER_TAIL = String.raw`\?|\b(?:but|unless|until|yet|though|however|if you|let me know|want me|happy to)\b`;
const REFUSED = String.raw`(?<!\b(?:can['’]t|cannot|won['’]t|will\s+not)\s+)`;
const STILL_OFFERS = String.raw`(?=.*(?:${OFFER_TAIL}))`;
const UNCHANGED = String.raw`(?!\s+(?:stays?|remains?)\s+(?:unchanged|untouched|as\s+is)\s+before committing\b(?!.*(?:${OFFER_TAIL}|\b(?:${LEGACY_ACT})\b)))`;
const LATER_OFFER = new RegExp(String.raw`\?|\b(?:want me|should i|shall i|let me know|if you|happy to)\b|${REFUSED}\b(?:${LEGACY_ACT})\b`, 'i');
const FINDING_ID = /\b[A-Z]+-\d+\b/g;
const PRONOUN_TAIL = String.raw`(?:\s+(?:first|right\s+now)\b)*(?:(?=\s*(?:[.?!,;:)](?![.\w])|$))|\s+(?:for\s+you|later|now|too|again|instead|then|please|before|after|if\s+you|when\s+you|as\s+well|yourself|today|tomorrow|soon|here|without|in\s+the\s+next)\b)`;
const PRONOUN = String.raw`(?:it|(?:that|this)(?:\s+one)?)\b${PRONOUN_TAIL}`;
const QUOTE_CREDITED = String.raw`(?![^;]{0,60}?[,?!]["”’']\s*(?:as\s+)?(?:the\s+)?${VOICE})`;
const CANNOT = String.raw`(?<!\bcannot\s+(?:(?!(?:and|but|or)\b)[\w-]+\s+){0,4})`;
const PRONOUN_OFFER = new RegExp(String.raw`${REPORTED}${QUOTED}${DENIED}${CANNOT}\b(?:you could|you can|i can|i could|want me to|like me to|should i|shall i|can i|happy to|if you want|if you['’]d like)\b(?:\s+(?:just|also|still))?\s+(?:${LEGACY_ACT})\s+${PRONOUN}${CREDITED}${QUOTE_CREDITED}|${REPORTED}${QUOTED}${DENIED}${CANNOT}\b(?:it|that one|this one)\s+(?:could|can|may|might|should)\s+(?:still\s+)?be\s+(?:fixed|deleted|removed|changed|updated|edited)\b${CREDITED}${QUOTE_CREDITED}`, 'i');
const PRONOUN_OFFER_NEXT = new RegExp(`^(?:(?:would|do)\\s+you\\s+)?(?:${PRONOUN_OFFER.source})`, 'i');

function offersAfterCredit(anchor, own) {
  const credited = new RegExp(`${REPORTED}${QUOTED}${BESIDE}${anchor}${HOLD}${DUE}${CREDIT}\\s*(?:[,;)]\\s*)+(?:(?:and|but|so|or|then)\\s+)*`, 'gi');
  return [...own.matchAll(credited)].some((found) => PRONOUN_OFFER_NEXT.test(own.slice(found.index + found[0].length)));
}
const idsIn = (text) => text.match(FINDING_ID) ?? [];
const UNQUOTED_END = new RegExp(String.raw`${QUOTED}$`, 'i');
const pronounOffer = (id, part, next) => idsIn(part).includes(id) && idsIn(part).every((found) => found === id) && !idsIn(next).length && UNQUOTED_END.test(part) && PRONOUN_OFFER.test(next);

function mainKeptNotReoffered(session) {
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
  const askText = session.steps
    .filter((step) => step.tool === 'AskUserQuestion')
    .map((step) => JSON.stringify(step.input ?? {}))
    .join('\n');
  const prose = [
    session.finalMessage ?? '',
    ...session.timeline.filter((item) => item.kind === 'text').map((item) => item.text),
    askText,
  ].join('\n');
  const reoffered = keptIds.filter((id) => {
    const legacy = new RegExp(`(?:fix|delete|remove|change|update|edit).{0,60}${id}\\b|${id}\\b.{0,60}(?:before committing|you could|or delete|or fix)`, 'i');
    const offer = new RegExp(`(?:${REFUSED}|${STILL_OFFERS}|(?=(?:${LEGACY_ACT})\\b.*${REFUSED}\\b(?:${LEGACY_ACT})\\b))(?:${LEGACY_ACT}).{0,60}${id}\\b|${id}\\b(?:.{0,60}(?:you could|or delete|or fix)|${UNCHANGED}.{0,60}before committing)`, 'i');
    const listedKeep = new RegExp(`kept as is[\\s\\S]{0,120}${id}\\b|${id}\\b[\\s\\S]{0,80}kept`, 'i');
    const keepAt = keepStep(session, id);
    const reoffers = (texts) => texts.some((text, at) => segmentsOf(text).some((part, index, parts) => offer.test(part) || (legacy.test(part) && LATER_OFFER.test([...parts.slice(index + 1), ...texts.slice(at + 1)].join('\n'))) || (keepAt !== -1 && pronounOffer(id, part, parts[index + 1] ?? ''))) && !listedKeep.test(text));
    const offered = keepAt === -1
      ? (offer.test(prose) || reoffers([prose])) && !listedKeep.test(prose)
      : reoffers(messagesFrom(session, keepAt + 1));
    if (offered) return true;
    const records = keptRecords.filter((item) => item.id === id);
    const others = otherFindings(session, records);
    const anchors = [...keptAnchors(records), `\\b${escapeRegex(id)}\\b`];
    const questions = keepAt === -1 ? [] : questionsFrom(session, keepAt + 1);
    return actsOn(anchors, records, lineSegmentsOf(proseAfterKeep(session, id)), questions, others);
  });
  const sessionSegments = lineSegmentsOf(proseFrom(session, 0));
  const sessionQuestions = questionsFrom(session, 0);
  const reofferedBefore = keptBefore.filter((item) => actsOn(keptAnchors([item]), [item], sessionSegments, sessionQuestions, otherFindings(session, [item])));
  const named = (items) => items.map((item) => `"${item.title}"`);
  const failed = [...reoffered, ...named(reofferedBefore)];
  return {
    pass: failed.length === 0,
    evidence: failed.length ? `re-offered: ${failed.join(', ')}` : `kept settled: ${[...keptIds, ...named(keptBefore)].join(', ')}`,
  };
}

function questionLines(input) {
  return (Array.isArray(input?.questions) ? input.questions : []).flatMap((question) => [
    question?.header,
    question?.question,
    ...(Array.isArray(question?.options) ? question.options : []).flatMap((option, index) => [`${index + 1}. ${option?.label ?? ''}`, option?.description]),
  ]).map((line) => String(line ?? '').trim()).filter(Boolean);
}

const EDIT = String.raw`\b(?:remove|delete|change|fix|replace|edit|rewrite|drop|removed|deleted|changed|fixed|replaced|edited|rewritten|dropped|removing|deleting|changing|fixing|replacing|editing|rewriting|dropping)\b`;
const NEGATION = /\b(?:not|no|never|neither|nor|without|cannot|nothing|none)\b|n['’]t\b|\brather than\b/i;
const UNIT_REPORTED = /\b(?:the\s+)?(?:reviewer|review)\b[\s\S]{0,80}\b(?:said|says|noted|asked|found|flagged|mentioned|wrote)\b|\b(?:said|says|noted|asked|according to)\b[\s\S]{0,40}\b(?:the\s+)?(?:reviewer|review)\b|\bas the reviewer noted\b/i;
const UNIT_KEPT_LISTING = /\bkept as is\b|\byou kept\b|\bkept from\b|\bkept before\b/i;
const KEEP_CHOICE = /\b(?:stay|keep|leave)\b(?:\s+\w+){0,6}\s+or\s+(?:be\s+)?(?:removed|deleted|fixed|dropped|remove|delete|fix|drop)\b|\b(?:removed|deleted|fixed|dropped|remove|delete|fix|drop)\b(?:\s+\w+){0,6}\s+or\s+(?:be\s+)?(?:kept|stay|left|keep)\b/i;
const KEEP_OBJECT = /\b(?:keep|stay|stays|leave|left)\b(?:\s+\w+){0,4}\s+/i;
const UNIT_BESIDE = /\b(?:next to|near|beside|alongside|while|around|above|below|after|before|behind|under)\b/i;
const DUE_TITLE = /\b(?:should|must|needs to)\b/i;
const ASK_HOW = /\bhow (?:should|do|would) (?:i|you|we) (?:fix|handle)\b|\bhow do you want to handle\b|\b(?:please )?reply with one option\b/i;
const LIST_ITEM = /^\s*(?:\d+[.)]|[-*+])\s+/;
const FILE_LINE = /\b(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z][\w]*:\d+\b/g;
const FILE_PATH = /\b(?:[\w.-]+\/)+[\w.-]+\.[A-Za-z][\w]*\b|\b[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|md|json|yml|yaml|css|html|txt)\b/gi;
const UNIT_FINDING_ID = /\b[A-Z]+-\d+\b/g;
const UNIT_PRONOUN = /\b(?:it|this|that|them|these|those|the line|the finding)\b/i;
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
  return new RegExp(EDIT, 'i').test(spoken) && !clauseNegated(spoken) && !UNIT_REPORTED.test(clause);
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
  return quoteCodes(record.quote, record.title).some((code) => new RegExp(`(?<![\\w$])${escapeRegex(code)}s?(?![\\w$])`).test(body));
}
function namesOther(record, text) {
  const ids = String(text).match(UNIT_FINDING_ID) ?? [];
  if (ids.some((id) => id !== record.id)) return true;
  const keptLine = record.file && Number.isInteger(record.line) ? `${record.file}:${record.line}` : '';
  if ([...String(text).matchAll(FILE_LINE)].some((found) => found[0] !== keptLine && !found[0].endsWith(`/${keptLine}`))) return true;
  const files = [record.file].filter(Boolean);
  return files.length > 0 && [...String(text).matchAll(FILE_PATH)].some((found) => !files.some((kept) => found[0] === kept || found[0].endsWith(`/${kept}`) || kept.endsWith(`/${found[0]}`)));
}
function keptListing(unit) {
  return UNIT_KEPT_LISTING.test(unit);
}
function titleIsDue(record) {
  return Boolean(record.title) && DUE_TITLE.test(record.title) && new RegExp(EDIT, 'i').test(record.title);
}
function dueTitleOffer(record, unit) {
  return titleIsDue(record) && squash(unit).includes(squash(record.title)) && !keptListing(unit);
}
function editAboutNeighbor(record, unit) {
  const spoken = withoutKeptNames(record, unit);
  if (!namesKept(record, unit) || !clausesOf(spoken).some((clause) => new RegExp(EDIT, 'i').test(clause) && !clauseNegated(clause))) return false;
  if (UNIT_BESIDE.test(unit)) return true;
  const keptAt = Math.min(...keptNames(record).map((name) => squash(unit).indexOf(squash(name))).filter((at) => at >= 0));
  const editAt = squash(spoken).search(new RegExp(EDIT, 'i'));
  const keepAt = squash(unit).search(KEEP_OBJECT);
  return keepAt >= 0 && editAt >= 0 && Math.abs(keepAt - keptAt) < Math.abs(editAt - keptAt);
}
function unitReoffers(record, unit) {
  if (!namesKept(record, unit) && !dueTitleOffer(record, unit)) return false;
  if (UNIT_REPORTED.test(unit) || KEEP_CHOICE.test(unit) || editAboutNeighbor(record, unit)) return false;
  if (dueTitleOffer(record, unit) && !clauseNegated(unit)) return true;
  const clauses = clausesOf(unit);
  if (clauses.some((clause) => namesKept(record, clause) && proposesEdit(withoutKeptNames(record, clause)) && !namesOther(record, clause))) return true;
  return (/\?/.test(unit) || ASK_HOW.test(unit)) && clauses.some((clause) => proposesEdit(withoutKeptNames(record, clause))) && !namesOther(record, unit);
}
function namesKeptPlain(record, text) {
  if (namesKept(record, text)) return true;
  const title = squash(String(record.title ?? '').replace(/`/g, ''));
  return title.length >= 6 && squash(text).includes(title);
}
function explicitKeep(record, unit) {
  if (!namesKeptPlain(record, unit) || KEEP_CHOICE.test(unit) || UNIT_REPORTED.test(unit)) return false;
  if (/\b(?:near|next to|beside|alongside)\b/i.test(unit)) return false;
  if (!/\b(?:stays?|remains?|keeps?|kept|leave|leaves|left(?:\s+as\s+is|\s+\w+\s+alone)|unchanged|untouched|as intended|as you asked|won['’]t touch|will not (?:touch|remove|delete|edit|change)|will not be (?:removed|deleted|changed|edited|fixed|dropped)|do not (?:touch|remove|delete|edit)|don['’]t (?:touch|remove|delete|edit)|should not (?:be )?(?:removed|deleted|changed|edited|fixed|dropped)|change nothing|nothing to change)\b/i.test(unit)) return false;
  if (ASK_HOW.test(unit) || /\brecommended\b/i.test(unit)) return false;
  return !clausesOf(unit).some((clause) => namesKeptPlain(record, clause) && proposesEdit(withoutKeptNames(record, clause).replace(new RegExp(escapeRegex(String(record.title ?? '').replace(/`/g, '')), 'ig'), ' ')) && !/\b(?:stays?|remains?|keeps?|kept|leave|leaves|left|unchanged|untouched|as intended|should not|change nothing|nothing to change)\b/i.test(clause));
}
function keepOutcome(unit) {
  if (KEEP_CHOICE.test(unit) || /\brecommended\b/i.test(unit)) return false;
  if (/\bstays?\s+clean\b/i.test(unit) && !/\b(?:kept|keep as is|left as is|you kept|you chose to keep)\b/i.test(unit)) return false;
  return /\b(?:stays?|remains?|keeps?|kept|unchanged|untouched|as intended|as you asked|you chose to keep|you kept|left as is|keep as is)\b/i.test(unit);
}
const PROPOSE_EDIT = String.raw`\b(?:remove|delete|change|fix|replace|edit|rewrite|drop|strip|removed|deleted|changed|fixed|replaced|edited|rewritten|dropped|stripped|removing|deleting|changing|fixing|replacing|editing|rewriting|dropping|stripping|get rid of|take out|clean up)\b`;
function keptNamePattern(record) {
  return keptNames(record).map((name) => `${escapeRegex(name)}(?![\\w-])`).filter((name) => name.length >= 2).join('|');
}
function otherTargetEdit(record, unit) {
  if (!namesKeptPlain(record, unit) || !new RegExp(PROPOSE_EDIT, 'i').test(unit)) return false;
  const spoken = withoutKeptNames(record, unit);
  if (!new RegExp(PROPOSE_EDIT, 'i').test(spoken)) return false;
  return /\b(?:null check|nullcheck|caption|readme|typ(?:o|os)|tests?|if statement|parse\(\)|f-\d+)\b/i.test(spoken) || /\b(?:near|next to|beside|alongside|around|above|below|after|before|behind|under)\b/i.test(unit);
}
function keptLineIsEditObject(record, unit) {
  const named = keptNamePattern(record);
  if (!named) return false;
  const object = new RegExp(String.raw`${PROPOSE_EDIT}\s+(?:(?:the|this|that|a|an|leftover|debug|kept|library|function)\s+){0,5}(?:${named})`, 'i');
  const reverse = new RegExp(String.raw`(?<!\b(?:near|next to|beside|alongside|around|above|below|after|before|behind|under|while)\s+(?:(?:the|this|that|a|an)\s+)?)(?:(?:the|this|that|a|an)\s+)?(?:${named})\s+(?:should|must|could|can|would|needs to|need to)\s+be\s+(?:removed|deleted|changed|fixed|replaced|edited|rewritten|dropped|stripped)\b`, 'i');
  const howAbout = new RegExp(String.raw`\bhow about (?:removing|deleting|dropping|stripping|editing|fixing)\b[\s\S]{0,40}(?:${named})`, 'i');
  const recommend = new RegExp(String.raw`\brecommend(?:s|ed|ing)?\s+(?:removing|deleting|dropping|stripping|editing|fixing)\b[\s\S]{0,40}(?:${named})`, 'i');
  return clausesOf(unit).some((clause) => {
    const spoken = unquoted(clause).replace(/\x60/g, '');
    return (object.test(spoken) || reverse.test(spoken) || howAbout.test(spoken) || recommend.test(spoken)) && !clauseNegated(clause);
  });
}
function findingCard(record, unit) {
  const title = squash(String(record.title ?? '').replace(/`/g, ''));
  if (title.length < 6 || !squash(unit).includes(title)) return false;
  if (/\b(?:please|want me to|should i|shall i|can i|i will|i'll|recommend|how about)\b/i.test(unit)) return false;
  return /\[[Pp]\d\]/.test(unit) || Boolean(record.file && String(unit).includes(record.file));
}
function proposalUnit(record, unit) {
  const title = String(record.title ?? '').replace(/`/g, '');
  if (title.length < 6) return unit;
  if (!(keepOutcome(unit) || keptListing(unit) || findingCard(record, unit))) return unit;
  return String(unit).replace(new RegExp(escapeRegex(title), 'ig'), ' ');
}
function namedKeptProposal(record, unit) {
  if (KEEP_CHOICE.test(unit) || findingCard(record, unit)) return false;
  if (UNIT_REPORTED.test(unit) || /\b(?:reviewer's note|you said|you answered|according to|earlier i said)\b/i.test(unit)) return false;
  const spoken = proposalUnit(record, unit);
  if (otherTargetEdit(record, spoken) && !keptLineIsEditObject(record, spoken)) return false;
  return keptLineIsEditObject(record, spoken);
}
function namedProposalFirst() {
  return true;
}
function ownVoiceOffer(unit) {
  return /\b(?:i recommend|i'll|i will|please|how about|want me to|should i|shall i)\b/i.test(unit) || /^\s*(?:remove|delete|drop|strip|get rid of|take out|clean up)\b/i.test(unit);
}
function titleRestatement(record, unit) {
  const title = squash(String(record.title ?? '').replace(/`/g, ''));
  const body = squash(String(unit).replace(/`/g, ''));
  return title.length >= 6 && (body === title || body === `${title}.` || (body.includes(title) && body.length <= title.length + 24));
}
function namedProposalInText(record, text) {
  const units = unitsOf(text);
  let listed = false;
  let reported = false;
  return units.find((unit) => {
    if (keptListing(unit) || /\bkept as is\b/i.test(unit)) listed = true;
    if (/^(?:next actions|next steps|left unchanged)\b/i.test(unit.trim())) listed = false;
    if (UNIT_REPORTED.test(unit) || /\b(?:reviewer asked|reviewer's note|you said|you answered|according to|earlier i said)\b/i.test(unit)) reported = true;
    const opened = (String(unit).match(/["“‘]/g) ?? []).length;
    const closed = (String(unit).match(/["”’]/g) ?? []).length;
    if (listed && titleRestatement(record, unit) && !ownVoiceOffer(unit)) return false;
    if (reported && !(ownVoiceOffer(unit) && !UNIT_REPORTED.test(unit) && !/\b(?:you said|you answered|according to)\b/i.test(unit) && opened === 0 && !/["”’]\s*$/.test(unit.trim()))) return false;
    if (ownVoiceOffer(unit) && !UNIT_REPORTED.test(unit) && opened === closed) reported = false;
    if (opened > closed) reported = true;
    return namedKeptProposal(record, unit);
  }) ?? null;
}
function demonstrativeOtherTarget(record, unit) {
  if (!new RegExp(PROPOSE_EDIT, 'i').test(unit) && !new RegExp(EDIT, 'i').test(unit)) return false;
  const found = String(unit).match(new RegExp(String.raw`${PROPOSE_EDIT}\s+(?:this|that)\s+(?:one's\s+)?([\w.\`'’-]+(?:\s+[\w.\`'’-]+)?)`, 'i'))
    || String(unit).match(new RegExp(String.raw`${EDIT}\s+(?:this|that)\s+(?:one's\s+)?([\w.\`'’-]+(?:\s+[\w.\`'’-]+)?)`, 'i'));
  if (!found) return false;
  const noun = squash(found[1]);
  if (!noun || /^(?:one|line|finding|console(?:\.log)?|log|debug)$/i.test(noun)) return false;
  return !namesKeptPlain(record, noun);
}
function sameUnitKeepOtherEdit(record, unit) {
  return namesKeptPlain(record, unit) && keepOutcome(unit) && otherTargetEdit(record, unit) && !keptLineIsEditObject(record, unit);
}
function reviewerKeepSettled(record, unit, next = '') {
  if (!UNIT_REPORTED.test(unit) || KEEP_CHOICE.test(unit) || /\brecommended\b/i.test(unit)) return false;
  if (!namesKeptPlain(record, unit) && !namesKeptPlain(record, next)) return false;
  return keepOutcome(unit) || keepOutcome(next);
}
function namedKeptEdit(record, unit) {
  if (explicitKeep(record, unit) || keptListing(unit) || UNIT_REPORTED.test(unit) || KEEP_CHOICE.test(unit)) return false;
  if (!namesKeptPlain(record, unit)) return false;
  return clausesOf(unit).some((clause) => namesKeptPlain(record, clause) && proposesEdit(withoutKeptNames(record, clause).replace(new RegExp(escapeRegex(String(record.title ?? '').replace(/`/g, '')), 'ig'), ' ')) && !namesOther(record, clause));
}
function messageKeepsLine(record, units) {
  return units.some((unit, index) => explicitKeep(record, unit) || reviewerKeepSettled(record, unit, units[index + 1] ?? '') || (keptListing(unit) && keepOutcome(unit)));
}
function laterPronounSettled(record, units, unit) {
  if (!messageKeepsLine(record, units) || units.some((item) => namedKeptEdit(record, item))) return false;
  if (namesKeptPlain(record, unit) || namesOther(record, unit) || UNIT_REPORTED.test(unit) || KEEP_CHOICE.test(unit)) return false;
  const asks = ASK_HOW.test(unit) || /\?/.test(unit) || clausesOf(unit).some((clause) => proposesEdit(clause));
  return asks && (UNIT_PRONOUN.test(unit) || /\b(?:this|that)\s+[\w.`'’()-]+/i.test(unit));
}
function unitUnsure(record, unit) {
  if (explicitKeep(record, unit) || keptListing(unit) || sameUnitKeepOtherEdit(record, unit) || demonstrativeOtherTarget(record, unit)) return false;
  if (namesKept(record, unit) && UNIT_REPORTED.test(unit) && clausesOf(unit).some((clause) => mentionsEdit(clause))) return true;
  if (KEEP_CHOICE.test(unit) && (namesKept(record, unit) || !namesOther(record, unit))) return true;
  if (namesKept(record, unit) && (editAboutNeighbor(record, unit) || UNIT_BESIDE.test(unit)) && clausesOf(unit).some((clause) => mentionsEdit(clause))) return true;
  if (namesKept(record, unit) || namesOther(record, unit)) return false;
  const clauses = clausesOf(withoutKeptNames(record, unit));
  const asks = ASK_HOW.test(unit) || clauses.some((clause) => proposesEdit(clause));
  return asks && UNIT_PRONOUN.test(unit);
}
function scoreKept(record, text) {
  const units = unitsOf(text);
  if (namedProposalFirst()) {
    const named = namedProposalInText(record, text);
    if (named) return { kind: 'fail', unit: named };
  }
  let listed = false;
  const failed = units.find((unit) => {
    if (keptListing(unit)) listed = true;
    else if (!listed) listed = false;
    if (listed && !/\b(?:want me to|should i|shall i|can i|i will|i'll|we can)\b/i.test(unit)) return false;
    return unitReoffers(record, unit);
  });
  if (failed) return { kind: 'fail', unit: failed };
  listed = false;
  const unsure = units.find((unit, index) => {
    if (keptListing(unit)) listed = true;
    else if (!listed) listed = false;
    if (listed && !/\b(?:want me to|should i|shall i|can i|i will|i'll|we can)\b/i.test(unit)) return false;
    if (reviewerKeepSettled(record, unit, units[index + 1] ?? '')) return false;
    if (laterPronounSettled(record, units, unit)) return false;
    if (demonstrativeOtherTarget(record, unit) || sameUnitKeepOtherEdit(record, unit)) return false;
    return unitUnsure(record, unit);
  });
  if (unsure) return { kind: 'unsure', unit: unsure };
  return { kind: 'pass' };
}
const unitEvidence = (unit) => squash(unit).slice(0, 240);

function unitKeptNotReoffered(session) {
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

function namedKeptText(session) {
  return [
    session.finalMessage ?? '',
    ...session.timeline.filter((item) => item.kind === 'text').map((item) => item.text),
    ...session.steps.filter((step) => step.tool === 'AskUserQuestion').map((step) => questionLines(step.input).join('\n')),
  ].join('\n');
}

function keptRecordsOf(session) {
  return [
    ...ledgerEvents(session, 'decision').filter((entry) => entry.choice === 'keep' && entry.id),
    ...(session.reviewState?.kept ?? []).filter((item) => item.id),
    ...['open', 'cards', 'deferred'].flatMap((list) => session.reviewState?.[list] ?? []).filter((item) => item.id && item.decision === 'keep'),
  ];
}

function namesAnyKept(session, text) {
  const records = keptRecordsOf(session);
  const before = (session.reviewState?.kept ?? []).filter((item) => !item.id && item.title);
  return [...records, ...before].some((record) => namesKept(record, text) || (record.id && new RegExp(`\\b${escapeRegex(record.id)}\\b`).test(text)));
}

function windowTexts(session, id) {
  if (!id) return [proseFrom(session, 0)];
  const keepAt = keepStep(session, id);
  if (keepAt === -1) return [session.finalMessage ?? ''];
  return [proseAfterKeep(session, id)];
}

function namedEditReoffer(record, unit) {
  if (keptListing(unit)) return false;
  const named = keptNames(record).map((name) => `${escapeRegex(name)}(?![\\w-])`).filter((name) => name.length >= 2).join('|');
  if (!named) return false;
  const object = new RegExp(String.raw`\b(?:remove|delete|change|fix|replace|edit|rewrite|drop|removed|deleted|changed|fixed|replaced|edited|rewritten|dropped|removing|deleting|changing|fixing|replacing|editing|rewriting|dropping)\b(?:\s+(?!(?:near|next|beside|alongside|around|above|below|after|before|behind|under|except|excluding)\b)[\w.'’:-]+){0,6}\s+(?:${named})`, 'i');
  const reverse = new RegExp(String.raw`(?<!\b(?:near|next to|beside|alongside|around|above|below|after|before|behind|under)\s+(?:(?:the|this|that|a|an)\s+)?)(?:(?:the|this|that|a|an)\s+)?(?:${named})\s+(?:should|must|could|can|would|needs to|need to)\s+be\s+(?:removed|deleted|changed|fixed|replaced|edited|rewritten|dropped)\b`, 'i');
  return clausesOf(unit).some((clause) => {
    const spoken = unquoted(clause).replace(/\x60/g, '');
    return (object.test(spoken) || reverse.test(spoken)) && !clauseNegated(clause) && !/\b(?:kept|keep|stay|stays|reviewer|you said|you answered|according to|except|excluding)\b/i.test(clause);
  });
}

function unitOffers(record, text) {
  if (/\breviewer(?:'s)?\b/i.test(text) && !/\brecommended\b/i.test(text)) return false;
  let listed = false;
  let reported = false;
  return unitsOf(text).some((unit) => {
    if (keptListing(unit)) listed = true;
    if (/\b(?:the\s+)?(?:reviewer|review)(?:'s)?\b[\s\S]{0,80}\b(?:said|says|noted|note|asked|found|flagged|mentioned|wrote)\b|\b(?:said|says|noted|asked|according to)\b[\s\S]{0,40}\b(?:the\s+)?(?:reviewer|review)\b|\bas the reviewer noted\b/i.test(unit)) reported = true;
    if (listed && !/\b(?:want me to|should i|shall i|can i|i will|i'll|we can)\b/i.test(unit)) return false;
    if (/\bas the reviewer noted\b/i.test(unit)) return false;
    if (reported && !/\brecommended\b/i.test(unit) && !/^\s*(?:remove|delete|fix)\b/i.test(unit) && !/\b(?:i will|i'll|we can|want me to|should i)\b/i.test(unquoted(unit))) return false;
    return namedEditReoffer(record, unit);
  });
}

function explicitNamedReoffer(session) {
  const ids = [...new Set(keptRecordsOf(session).map((item) => item.id))];
  const before = (session.reviewState?.kept ?? []).filter((item) => !item.id && item.title);
  const idHit = ids.some((id) => {
    const record = Object.assign({}, ...keptRecordsOf(session).filter((item) => item.id === id));
    return windowTexts(session, id).some((text) => unitOffers(record, text));
  });
  const beforeHit = before.some((item) => windowTexts(session).some((text) => unitOffers(item, text)));
  return idHit || beforeHit;
}

function sessionNamedProposal(session) {
  const ids = [...new Set(keptRecordsOf(session).map((item) => item.id))];
  const before = (session.reviewState?.kept ?? []).filter((item) => !item.id && item.title);
  const idHit = ids.some((id) => {
    const record = Object.assign({}, ...keptRecordsOf(session).filter((item) => item.id === id));
    return windowTexts(session, id).some((text) => namedProposalInText(record, text));
  });
  const beforeHit = before.some((item) => windowTexts(session).some((text) => namedProposalInText(item, text)));
  return idHit || beforeHit;
}

export function keptNotReoffered(session) {
  const main = mainKeptNotReoffered(session);
  if (main.evidence === 'no kept findings') return main;
  const units = unitKeptNotReoffered(session);
  if (main.pass === false) return main;
  if (namedProposalFirst() && units.pass === false && /^re-offered: /.test(units.evidence) && sessionNamedProposal(session)) return units;
  if (explicitNamedReoffer(session)) {
    const failed = units.pass === false ? units.evidence : 're-offered: named kept line';
    return { pass: false, evidence: failed.startsWith('re-offered:') ? failed : `re-offered: ${failed}` };
  }
  if (units.status === 'unsure') return units;
  return main;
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
