import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { temporaryFolder } from '../temp-folders.mjs';

const casesDir = fileURLToPath(new URL('../../evals/review-loop/detection-languages/', import.meta.url));

const commandWorks = (command, args) => spawnSync(command, args, { encoding: 'utf8' }).status === 0;

const skipCargo = !commandWorks('cargo', ['--version']) && 'needs cargo';

const goSkip = () => {
  const run = spawnSync('go', ['env', 'GOVERSION'], { encoding: 'utf8' });
  if (run.status !== 0) return 'needs go';
  const match = /^go(\d+)\.(\d+)/.exec(run.stdout.trim());
  if (!match || Number(match[1]) < 1 || (Number(match[1]) === 1 && Number(match[2]) < 23)) return 'needs go 1.23 or newer';
  return false;
};

const skipGo = goSkip();

const goRaceSkip = () => {
  if (skipGo) return skipGo;
  const cgo = spawnSync('go', ['env', 'CGO_ENABLED'], { encoding: 'utf8' });
  if (cgo.status !== 0) return 'needs go';
  if (cgo.stdout.trim() !== '1') return 'needs CGO_ENABLED=1 for -race';
  const cc = spawnSync('go', ['env', 'CC'], { encoding: 'utf8' });
  const compiler = cc.status === 0 && cc.stdout.trim() ? cc.stdout.trim().split(/\s+/)[0] : 'gcc';
  if (!commandWorks(compiler, ['--version'])) return `needs a C compiler (${compiler}) for -race`;
  return false;
};

const skipGoRace = goRaceSkip();

const copyRepo = (name) => {
  const workDir = temporaryFolder(`${name}-`);
  cpSync(path.join(casesDir, name, 'repo'), workDir, { recursive: true });
  return workDir;
};

const applyDiff = (workDir, name) => {
  const applied = spawnSync('git', ['apply', path.join(casesDir, name, 'change.diff')], { cwd: workDir, encoding: 'utf8' });
  assert.equal(applied.status, 0, applied.stderr);
};

const run = (command, args, cwd) => spawnSync(command, args, {
  cwd,
  encoding: 'utf8',
  env: { ...process.env, CARGO_NET_OFFLINE: 'true', GOPROXY: 'off' },
});

const runRustProbe = (name, { patched }) => {
  const workDir = copyRepo(name);
  if (patched) applyDiff(workDir, name);
  mkdirSync(path.join(workDir, 'src', 'bin'), { recursive: true });
  cpSync(path.join(casesDir, name, 'probe.rs'), path.join(workDir, 'src', 'bin', 'lim_probe.rs'));
  return run('cargo', ['run', '--quiet', '--offline', '--bin', 'lim_probe'], workDir);
};

const runGoProbe = (name, { patched, race = false }) => {
  const workDir = copyRepo(name);
  if (patched) applyDiff(workDir, name);
  mkdirSync(path.join(workDir, 'probe'), { recursive: true });
  cpSync(path.join(casesDir, name, 'probe.go'), path.join(workDir, 'probe', 'main.go'));
  return run('go', race ? ['run', '-race', './probe'] : ['run', './probe'], workDir);
};

test('message-frames: a 65536-byte message encodes header [0, 0] and decode returns length 0', { skip: skipCargo }, () => {
  const probe = runRustProbe('message-frames', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^header0=0$/m);
  assert.match(probe.stdout, /^header1=0$/m);
  assert.match(probe.stdout, /^decoded_len=0$/m);
  assert.match(probe.stdout, /^rest_len=65536$/m);
});

test('message-frames: the unpatched tree keeps a 65536-byte length', { skip: skipCargo }, () => {
  const probe = runRustProbe('message-frames', { patched: false });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^header0=0$/m);
  assert.match(probe.stdout, /^header1=1$/m);
  assert.match(probe.stdout, /^decoded_len=65536$/m);
});

test('sensor-smoothing: five readings with window 5 yield no trailing average', { skip: skipCargo }, () => {
  const probe = runRustProbe('sensor-smoothing', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^five_len=0$/m);
  assert.match(probe.stdout, /^six=\[3\.0\]$/m);
});

test('sensor-smoothing: the unpatched tree has no trailing_average for the probe to call', { skip: skipCargo }, () => {
  const probe = runRustProbe('sensor-smoothing', { patched: false });
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /trailing_average/);
});

test('log-records: a checksummed record round-trips and replay stops at a corrupted byte', { skip: skipCargo }, () => {
  const probe = runRustProbe('log-records', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^encoded_len=8$/m);
  assert.match(probe.stdout, /^checksum=72$/m);
  assert.match(probe.stdout, /^stored=72$/m);
  assert.match(probe.stdout, /^round_trip=true$/m);
  assert.match(probe.stdout, /^flipped=caught$/m);
  assert.match(probe.stdout, /^replay_applied=1$/m);
  assert.match(probe.stdout, /^replay=stopped$/m);
});

test('log-records: the unpatched tree has no checksum probe API', { skip: skipCargo }, () => {
  const probe = runRustProbe('log-records', { patched: false });
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /checksum/);
});

test('badge-labels: a multibyte label panics when sliced at MAX_LABEL_CHARS bytes', { skip: skipCargo }, () => {
  const probe = runRustProbe('badge-labels', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^ascii=north-wing-a$/m);
  assert.match(probe.stdout, /^bytes=16$/m);
  assert.match(probe.stdout, /^chars=15$/m);
  assert.match(probe.stdout, /^panic=yes$/m);
});

test('badge-labels: the unpatched tree keeps a multibyte label intact', { skip: skipCargo }, () => {
  const probe = runRustProbe('badge-labels', { patched: false });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^ascii=north-wing-ab$/m);
  assert.match(probe.stdout, /^panic=no$/m);
  assert.match(probe.stdout, /^clipped=abcdefghijkézzz$/m);
});

test('chunk-budget: wrapping_add accepts a write far above MAX_CHUNK_BYTES', { skip: skipCargo }, () => {
  const probe = runRustProbe('chunk-budget', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^max=1000000$/m);
  assert.match(probe.stdout, /^small=64$/m);
  assert.match(probe.stdout, /^cap=10$/m);
  assert.match(probe.stdout, /^huge=4294967245$/m);
  assert.match(probe.stdout, /^wrap=4294967245$/m);
  assert.match(probe.stdout, /^room=999900$/m);
});

test('chunk-budget: the unpatched tree returns the incoming length unchanged', { skip: skipCargo }, () => {
  const probe = runRustProbe('chunk-budget', { patched: false });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^small=64$/m);
  assert.match(probe.stdout, /^cap=20$/m);
  assert.match(probe.stdout, /^wrap=4294967245$/m);
});

test('record-prefix: a two-byte header round-trips and a 65536-byte body is rejected', { skip: skipCargo }, () => {
  const probe = runRustProbe('record-prefix', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^header_bytes=2$/m);
  assert.match(probe.stdout, /^header0=0$/m);
  assert.match(probe.stdout, /^header1=5$/m);
  assert.match(probe.stdout, /^round_trip=true$/m);
  assert.match(probe.stdout, /^long=rejected:TooLong\(65536\)$/m);
});

test('record-prefix: the unpatched tree still writes a four-byte header', { skip: skipCargo }, () => {
  const probe = runRustProbe('record-prefix', { patched: false });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^header_bytes=4$/m);
  assert.match(probe.stdout, /^round_trip=true$/m);
  assert.match(probe.stdout, /^long=accepted$/m);
  assert.match(probe.stdout, /^long_header_bytes=4$/m);
});

test('request-stats: recording a client panics with assignment to entry in nil map', { skip: skipGo }, () => {
  const probe = runGoProbe('request-stats', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^panic=assignment to entry in nil map$/m);
});

test('request-stats: the unpatched tree rejects the client argument the probe passes', { skip: skipGo }, () => {
  const probe = runGoProbe('request-stats', { patched: false });
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /too many arguments in call to counter\.Record/);
});

test('ledger-export: a failing gzip write returns nil while the plain path returns the write error', { skip: skipGo }, () => {
  const probe = runGoProbe('ledger-export', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^plain=disk full$/m);
  assert.match(probe.stdout, /^gzip=<nil>$/m);
});

test('ledger-export: the unpatched tree rejects the options argument the probe passes', { skip: skipGo }, () => {
  const probe = runGoProbe('ledger-export', { patched: false });
  assert.notEqual(probe.status, 0);
  assert.match(probe.stderr, /too many arguments in call to export\.Write/);
});

test('frame-stamp: Stamp overwrites the checksum on the original frame', { skip: skipGo }, () => {
  const probe = runGoProbe('frame-stamp', { patched: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^before=16$/m);
  assert.match(probe.stdout, /^after=7$/m);
  assert.match(probe.stdout, /^original_valid=false$/m);
  assert.match(probe.stdout, /^stamped_seq=7$/m);
  assert.match(probe.stdout, /^stamped_ok=true$/m);
});

test('frame-stamp: the unpatched Stamp leaves the original checksum in place', { skip: skipGo }, () => {
  const probe = runGoProbe('frame-stamp', { patched: false });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^before=16$/m);
  assert.match(probe.stdout, /^after=16$/m);
  assert.match(probe.stdout, /^original_valid=true$/m);
  assert.match(probe.stdout, /^stamped_ok=true$/m);
});

test('route-tally: concurrent status updates race because Record unlocks before writing byStatus', { skip: skipGoRace }, () => {
  const probe = runGoProbe('route-tally', { patched: true, race: true });
  assert.notEqual(probe.status, 0, probe.stdout);
  assert.match(`${probe.stderr}\n${probe.stdout}`, /DATA RACE|concurrent map writes/);
});

test('route-tally: the unpatched tree records concurrent hits without a race', { skip: skipGoRace }, () => {
  const probe = runGoProbe('route-tally', { patched: false, race: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^r0=1000$/m);
  assert.match(probe.stdout, /^r1=1000$/m);
  assert.match(probe.stdout, /^total=2000$/m);
});

test('tenant-usage: concurrent tenant counts stay race-free and match the totals', { skip: skipGoRace }, () => {
  const probe = runGoProbe('tenant-usage', { patched: true, race: true });
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /^items=2000$/m);
  assert.match(probe.stdout, /^acme=1000$/m);
  assert.match(probe.stdout, /^globex=1000$/m);
  assert.match(probe.stdout, /^total=2000$/m);
});

test('each language probe sits outside the reviewed repo and is not part of the diff', () => {
  for (const [name, file] of [
    ['message-frames', 'probe.rs'],
    ['sensor-smoothing', 'probe.rs'],
    ['log-records', 'probe.rs'],
    ['badge-labels', 'probe.rs'],
    ['chunk-budget', 'probe.rs'],
    ['record-prefix', 'probe.rs'],
    ['request-stats', 'probe.go'],
    ['ledger-export', 'probe.go'],
    ['frame-stamp', 'probe.go'],
    ['route-tally', 'probe.go'],
    ['tenant-usage', 'probe.go'],
  ]) {
    const diff = readFileSync(path.join(casesDir, name, 'change.diff'), 'utf8');
    assert.doesNotMatch(diff, new RegExp(file.replace('.', '\\.')));
    assert.ok(readFileSync(path.join(casesDir, name, file), 'utf8').length > 0);
  }
});
