#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseValue, TLA_TOOLS } from './check-loop-model.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const modelFolder = path.join(root, 'scripts', 'gate-model');
const outFile = path.join(modelFolder, 'traces.json');
const SEED = 562;
const COUNT = 300;
const DEPTH = 16;

export function parseSimulateTrace(text) {
  const states = [];
  for (const block of text.split(/^STATE_\d+ ==\s*$/m).slice(1)) {
    const variables = {};
    for (const part of block.split(/^\/\\ /m).filter((piece) => piece.trim() && !piece.trim().startsWith('----') && !piece.trim().startsWith('=='))) {
      const match = part.match(/^(\w+) = ([\s\S]*)$/);
      if (!match) continue;
      const valueText = match[2].replace(/\n=+\s*$/, '').trim();
      variables[match[1]] = parseValue(valueText);
    }
    if (variables.cmd) states.push(variables);
  }
  return states;
}

export function commandsOf(states) {
  return states.slice(1).map((state) => state.cmd.name);
}

export function checksOf(states) {
  return states.slice(1).filter((state) => /^(check|partial|addAll|noVerify|two)/.test(state.cmd.name)).map((state) => ({
    cmd: state.cmd.name,
    decision: state.lastDecision,
  }));
}

function simulate(folder) {
  const dump = path.join(folder, 'trace');
  const result = spawnSync('java', [
    '-XX:+UseParallelGC', '-cp', TLA_TOOLS.path, 'tlc2.TLC',
    '-simulate', `file=${dump},num=${COUNT}`, '-depth', String(DEPTH), '-seed', String(SEED),
    '-config', path.join(folder, 'CommitGate.cfg'), 'CommitGate',
  ], { cwd: folder, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  return readdirSync(folder).filter((name) => name.startsWith('trace_')).sort().map((name) => parseSimulateTrace(readFileSync(path.join(folder, name), 'utf8')));
}

async function main() {
  if (process.argv.length > 2) throw new Error(`unknown argument ${process.argv[2]}; run with no arguments to rewrite scripts/gate-model/traces.json`);
  const folder = mkdtempSync(path.join(tmpdir(), 'gate-traces-'));
  try {
    copyFileSync(path.join(modelFolder, 'CommitGate.tla'), path.join(folder, 'CommitGate.tla'));
    copyFileSync(path.join(modelFolder, 'CommitGate.cfg'), path.join(folder, 'CommitGate.cfg'));
    const simulated = simulate(folder);
    const traces = simulated.map((states, index) => ({
      name: `tlc-${index}`,
      steps: commandsOf(states),
      checks: checksOf(states),
    }));
    writeFileSync(outFile, `${JSON.stringify({ seed: SEED, depth: DEPTH, traces }, null, 2)}\n`);
    console.log(`wrote ${traces.length} traces to ${path.relative(root, outFile)}`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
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
