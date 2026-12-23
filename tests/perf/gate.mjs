// Compares measurements with limits.json. A budget that is met today fails the run when it breaks.
// One that is missed has a `limit` as well: it fails only when it gets worse than that, and is
// reported as missed either way. A system without a limit is only reported.
import { appendFileSync, readFileSync } from 'node:fs';

const limits = JSON.parse(readFileSync(new URL('limits.json', import.meta.url), 'utf8'));

/** The verdict on one measurement. */
export function judge(name, value, system = process.platform) {
  const { what, unit, budget, limit } = limits[name];
  const within = value <= budget;
  const most = limit === undefined ? budget : typeof limit === 'number' ? limit : limit[system];
  const ok = within || most === undefined || value <= most;
  const verdict = within
    ? 'within budget'
    : !ok
      ? `FAILED, more than ${most} ${unit}`
      : most === undefined
        ? 'budget MISSED, no limit set for this system yet'
        : `budget MISSED, no worse than the ${most} ${unit} allowed`;
  return { ok, line: `${what}: ${value.toFixed(1)} ${unit} (budget ${budget}): ${verdict}` };
}

/** Prints measurements, also on the page of a GitHub run, and says whether all are allowed. */
export function report(measured) {
  const verdicts = Object.entries(measured).map(([name, value]) => judge(name, value));
  const text = verdicts.map((v) => `- ${v.line}`).join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  return verdicts.every((v) => v.ok);
}

export const median = (values) => at(values, 0.5);
export const at = (values, share) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(share * values.length))];
