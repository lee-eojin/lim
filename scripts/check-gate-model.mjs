#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseTrace, TLA_TOOLS } from './check-loop-model.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const defaultModel = path.join(root, 'scripts', 'gate-model');
const SHORTEST_TRACE_WORKERS = 1;

const BROKEN = {
  SkipOnceConsumedOnceACommitLands: () => 'a commit landed after skip-once, and pendingSkip still treats the skip as pending.',
  DeclinedSkipStillPending: () => 'a declined commit prompt cleared the one-time skip before any commit landed.',
  HeadMoveDeniesReuse: () => 'HEAD moved past the review, and the recorded lastDecision still reused that review.',
  UnreviewedFileDenies: () => 'a file that was not in the review changed, and the recorded lastDecision did not deny the commit.',
  ReviewedEditAsks: () => 'a reviewed file changed again after the review, and the recorded lastDecision did not ask.',
  PartialStageAsks: () => 'a git add of some paths left the staged tree short of the review, and the recorded lastDecision did not ask.',
  StagedMismatchDenies: () => 'a commit whose staged tree differs from the review was allowed or asked when it must deny.',
  EmptyIndexPlainCommitAsks: () => 'a plain commit whose index matches HEAD and is short of the review did not ask.',
  PlainCommitUsesIndex: () => 'a plain commit whose index differs from the reviewed working tree was not denied.',
  CommitAllUsesWork: () => 'git commit -a of the reviewed working tree was not asked.',
  AddAllCommitUsesWork: () => 'git add -A && git commit of the reviewed working tree was not asked.',
  NoVerifyKeepsDeny: () => 'commitVerdict turned a deny into ask because the commit skipped git hooks.',
  SkipCoversOnlyFirstCommit: () => 'one skip covered a second commit in the same command.',
  GateOffClearsSkip: () => 'gate --off left skip-once pending.',
  SkipHonorsGateOff: () => 'a skip asked before gate --off or a later gate --on was still pending.',
  GateOffIgnoresCommit: () => 'the commit gate was off, and the recorded lastDecision still judged the commit.',
};

export function readConfig(text) {
  const invariants = [...text.matchAll(/^INVARIANT\s+(\w+)\s*$/gm)].map((match) => match[1]);
  if (!invariants.length) throw new Error('CommitGate.cfg names no INVARIANT');
  return { invariants };
}

export function describeTrace(trace, invariant) {
  const steps = [];
  const shown = (value) => {
    if (Array.isArray(value)) return `{${value.join(', ')}}`;
    if (value && typeof value === 'object') return `{${Object.entries(value).map(([file, version]) => `${file}:${version}`).join(', ')}}`;
    return String(value);
  };
  trace.forEach(({ cmd, lastCmd, lastDecision, gateOn, skipFile, skipFresh, landedSinceSkip, skipConsumed, reviewed, work, index, head, reviewHead }, step) => {
    if (step === 0) return;
    const name = cmd?.name ?? lastCmd ?? 'step';
    const text = {
      gateOn: 'gate --on',
      gateOff: 'gate --off',
      skipOnce: 'gate --skip-once',
      review: 'a finished review of the working tree',
      editA: 'edit src/a.js',
      editB: 'edit src/b.js',
      stageAll: 'git add -A',
      stagePartial: 'git add of some paths',
      stageBase: 'unstage back to HEAD',
      checkPlain: 'git commit (index)',
      checkAll: 'git commit -a',
      partialAddCommit: 'git add of some paths && git commit',
      addAllCommit: 'git add -A && git commit',
      noVerifyCommit: 'git commit --no-verify',
      noVerifyAll: 'git commit -a --no-verify',
      twoCommits: 'git commit && git commit',
      decline: 'decline the commit prompt',
      land: 'the commit lands',
      reset: 'git reset moves HEAD back',
      idle: 'idle',
    }[name] ?? name;
    const skip = !skipFile ? 'no skip' : !skipFresh ? 'stale skip file' : landedSinceSkip || skipConsumed ? 'skip file still present after a commit landed' : 'skip pending';
    const moved = reviewed && JSON.stringify(head) !== JSON.stringify(reviewHead);
    const headText = moved ? 'HEAD moved' : 'HEAD at the review';
    steps.push(`${step}. ${text}. Now gate ${gateOn ? 'on' : 'off'}, ${skip}, ${headText}, work ${shown(work)}, index ${shown(index)}, last ${lastDecision}.`);
  });
  return [...steps, `Broken: ${BROKEN[invariant]?.() ?? invariant}`];
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function ensureJar() {
  if (existsSync(TLA_TOOLS.path) && sha256(TLA_TOOLS.path) === TLA_TOOLS.sha256) return TLA_TOOLS.path;
  mkdirSync(path.dirname(TLA_TOOLS.path), { recursive: true });
  console.log(`downloading ${TLA_TOOLS.url}`);
  const response = await fetch(TLA_TOOLS.url);
  if (!response.ok) throw new Error(`download failed: HTTP ${response.status}`);
  const partial = `${TLA_TOOLS.path}.part`;
  writeFileSync(partial, Buffer.from(await response.arrayBuffer()));
  const actual = sha256(partial);
  if (actual !== TLA_TOOLS.sha256) {
    rmSync(partial, { force: true });
    throw new Error(`tla2tools.jar has sha256 ${actual}, expected ${TLA_TOOLS.sha256}; nothing was kept`);
  }
  renameSync(partial, TLA_TOOLS.path);
  return TLA_TOOLS.path;
}

export function tlcCommand(jar, folder, config, workers, env = process.env) {
  const run = `${path.basename(config, '.cfg')}-${workers}`;
  const tempFolder = path.join(folder, 'tmp', run);
  const args = [
    '-XX:+UseParallelGC', `-Djava.io.tmpdir=${tempFolder}`, '-cp', jar, 'tlc2.TLC', '-config', config, '-deadlock',
    '-workers', String(workers), '-metadir', path.join(folder, 'states', run), 'CommitGate',
  ];
  return { args, tempFolder, env: { ...env, TMPDIR: tempFolder, TMP: tempFolder, TEMP: tempFolder } };
}

function runTlc(jar, folder, config, workers) {
  return new Promise((resolve, reject) => {
    const { args, tempFolder, env } = tlcCommand(jar, folder, config, workers);
    mkdirSync(tempFolder, { recursive: true });
    const tlc = spawn('java', args, { cwd: folder, env });
    let output = '';
    tlc.stdout.on('data', (chunk) => { output += chunk; });
    tlc.stderr.on('data', (chunk) => { output += chunk; });
    tlc.on('error', (error) => reject(new Error(`could not run java: ${error.message}. TLC needs Java 11 or later on PATH`)));
    tlc.on('close', (code) => resolve({ code, output }));
  });
}

function readOptions(args) {
  const options = { invariants: [] };
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--model') options.model = path.resolve(args[++index]);
    else if (args[index] === '--invariant') { if (!options.invariants.includes(args[index + 1])) options.invariants.push(args[index + 1]); index += 1; }
    else throw new Error(`unknown argument ${args[index]}; use --model <folder> and --invariant <name>`);
  }
  return options;
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  const modelFolder = options.model ?? defaultModel;
  const configText = readFileSync(path.join(modelFolder, 'CommitGate.cfg'), 'utf8');
  const bounds = readConfig(configText);
  const unknown = options.invariants.filter((name) => !bounds.invariants.includes(name));
  if (unknown.length) throw new Error(`no invariant ${unknown.join(', ')} in CommitGate.cfg`);
  const invariants = options.invariants.length ? options.invariants : bounds.invariants;

  const jar = await ensureJar();
  const workFolder = mkdtempSync(path.join(tmpdir(), 'gate-model-'));
  copyFileSync(path.join(modelFolder, 'CommitGate.tla'), path.join(workFolder, 'CommitGate.tla'));
  const baseConfig = configText.replace(/^INVARIANT\s+\w+\s*$/gm, '').trimEnd();
  console.log(`CommitGate from ${path.relative(root, modelFolder) || modelFolder}`);

  let results;
  try {
    if (!options.invariants.length) {
      const config = path.join(workFolder, 'CommitGate.cfg');
      writeFileSync(config, `${baseConfig}\n\n${invariants.map((name) => `INVARIANT ${name}`).join('\n')}\n`);
      const startedAt = Date.now();
      const workers = Math.max(1, availableParallelism());
      const { output } = await runTlc(jar, workFolder, config, workers);
      const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
      results = invariants.map((invariant) => ({ invariant, output, seconds }));
    } else {
      results = await Promise.all(invariants.map(async (invariant) => {
        const config = path.join(workFolder, `${invariant}.cfg`);
        writeFileSync(config, `${baseConfig}\n\nINVARIANT ${invariant}\n`);
        const startedAt = Date.now();
        const workers = Math.max(1, Math.floor(availableParallelism() / invariants.length));
        let { output } = await runTlc(jar, workFolder, config, workers);
        if (workers > 1 && /^Error: Invariant \w+ is violated/m.test(output)) ({ output } = await runTlc(jar, workFolder, config, SHORTEST_TRACE_WORKERS));
        return { invariant, output, seconds: ((Date.now() - startedAt) / 1000).toFixed(1) };
      }));
    }
  } finally {
    rmSync(workFolder, { recursive: true, force: true });
  }
  let status = 0;
  for (const { invariant, output, seconds } of results) {
    const states = output.match(/^(\d+) states generated, (\d+) distinct states found/m);
    const size = states ? `${states[2]} distinct states` : 'no state count';
    const violated = output.match(/^Error: Invariant (\w+) is violated/m)?.[1];
    if (output.includes('Model checking completed. No error has been found.')) {
      console.log(`PASS ${invariant} (${size}, ${seconds} s)`);
    } else if (violated === invariant) {
      status = Math.max(status, 1);
      console.log(`FAIL ${invariant} (${seconds} s)`);
      for (const line of describeTrace(parseTrace(output), invariant)) console.log(`  ${line}`);
    } else if (violated) {
      status = Math.max(status, 1);
      if (invariant === violated) {
        console.log(`FAIL ${invariant} (${seconds} s)`);
        for (const line of describeTrace(parseTrace(output), invariant)) console.log(`  ${line}`);
      } else {
        console.log(`PASS ${invariant} (${size}, ${seconds} s)`);
      }
    } else {
      status = 2;
      console.log(`ERROR ${invariant}: TLC did not finish the check (modeling error or tool problem). TLC output:`);
      console.log(output.trim().split('\n').slice(-40).join('\n'));
    }
  }
  process.exit(status);
}

function isEntryPoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(2);
  });
}
