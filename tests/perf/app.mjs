// Measures a release build of the real app: launch to first prompt, idle memory, and size.
//   node tests/perf/app.mjs <path of the lumen program> [launches]
// It runs in a home folder of its own on macOS and Linux. On Windows the app's data folder can't be
// moved that way, so there it runs only in CI. WebKit's processes don't belong to the app on macOS:
// what counts is every one that appears after the launch, so nothing else should start meanwhile.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { median, report } from './gate.mjs';

const [given = '', launches = '7'] = process.argv.slice(2);
const program = given && resolve(given); // the app starts in another folder
const system = process.platform;
if (!program || !existsSync(program)) throw new Error('usage: app.mjs <lumen program> [launches]');
if (system === 'win32' && !process.env.CI) throw new Error('on Windows this runs only in CI');

const home = mkdtempSync(join(tmpdir(), 'lumen-perf-'));
if (system === 'darwin') mkdirSync(join(home, 'Library'));
writeFileSync(join(home, '.zshrc'), "PROMPT='%~ %% '\n");
writeFileSync(join(home, '.bashrc'), "PS1='\\w $ '\n");
const { XDG_DATA_HOME, XDG_CONFIG_HOME, XDG_CACHE_HOME, ZDOTDIR, ...inherited } = process.env;
const env = { ...inherited, ...(system === 'win32' ? {} : { HOME: home }) };

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' });

/** What the app did until now, with the time since the launch. */
const steps = (trace, started) =>
  readFileSync(trace, 'utf8')
    .trim()
    .split('\n')
    .map((line) => line.replace(/^[\d.]+/, (at) => `${Math.round(at - started)} ms`))
    .join(', ');

/** Launches the app; gives the process and the time to its first prompt. */
async function launch(count) {
  const trace = join(home, `trace-${count}`);
  const started = Date.now();
  const app = spawn(program, [], {
    cwd: home,
    env: { ...env, LUMEN_TRACE_STARTUP: trace },
    stdio: 'ignore',
  });
  for (let waited = 0; waited < 60_000; waited += 20) {
    await pause(20);
    if (!existsSync(trace)) continue;
    const drawn = /^([\d.]+) prompt drawn$/m.exec(readFileSync(trace, 'utf8'));
    if (drawn) return { app, took: Number(drawn[1]) - started, steps: steps(trace, started) };
  }
  app.kill();
  const reached = existsSync(trace) ? steps(trace, started) : 'nothing';
  throw new Error(`launch ${count + 1}: no prompt within a minute; reached: ${reached}`);
}

async function end(app) {
  const gone = new Promise((done) => app.once('exit', done));
  app.kill();
  await gone;
  await pause(500);
}

const webkit = () =>
  run('ps', '-A', '-o', 'pid=,comm=')
    .split('\n')
    .filter((line) => line.includes('com.apple.WebKit.'))
    .map((line) => Number.parseInt(line, 10));

/** A process and everything it started, from lines of "pid parent". */
function family(pid, lines) {
  const all = lines.map((line) => line.trim().split(/\s+/).map(Number));
  const found = [pid];
  for (const one of found) found.push(...all.filter((p) => p[1] === one).map((p) => p[0]));
  return found;
}

/** Memory in MB, shared pages counted once where the system can tell. */
function memory(pid, before) {
  if (system === 'win32') {
    const script =
      'Get-CimInstance Win32_Process | % { "$($_.ProcessId) $($_.ParentProcessId) $($_.PrivatePageCount)" }';
    const lines = run('powershell', '-NoProfile', '-Command', script).trim().split('\n');
    const mine = new Set(family(pid, lines));
    const sizes = lines.map((l) => l.trim().split(/\s+/).map(Number)).filter((p) => mine.has(p[0]));
    return sizes.reduce((sum, p) => sum + p[2], 0) / 2 ** 20;
  }
  const mine = family(pid, run('ps', '-A', '-o', 'pid=,ppid=').trim().split('\n'));
  if (system === 'linux') {
    const kb = mine.map((p) => {
      try {
        return Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'))[1]);
      } catch {
        return 0; // ended meanwhile
      }
    });
    return kb.reduce((sum, k) => sum + k, 0) / 1024;
  }
  const helpers = webkit().filter((p) => !before.includes(p));
  if (helpers.length === 0) throw new Error('WebKit’s processes were not found');
  const pids = [...mine, ...helpers].flatMap((p) => ['-p', String(p)]);
  const [, sum, unit] = /Summary Footprint: ([\d.]+) (MB|GB)/.exec(run('footprint', ...pids));
  return Number(sum) * (unit === 'GB' ? 1024 : 1);
}

const took = [];
let before = [];
let last;
for (let i = 0; i < Number(launches); i++) {
  if (last) await end(last);
  if (system === 'darwin') before = webkit();
  const { app, took: ms, steps } = await launch(i);
  took.push(ms);
  if (i === Number(launches) - 1) console.log(`the last launch: ${steps}`);
  last = app;
}
await pause(10_000);
const idle = memory(last.pid, before);
await end(last);

console.log(`launches: ${took.map((ms) => Math.round(ms)).join(', ')} ms (the first is left out)`);
const ok = report({
  start: median(took.slice(1)),
  memory: idle,
  size: gzipSync(readFileSync(program), { level: 9 }).length / 1e6,
});
process.exitCode = ok ? 0 : 1;
