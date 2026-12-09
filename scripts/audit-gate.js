const cp = require('child_process');
const fs = require('fs');
const path = require('path');

/**
 * Fails on a high or critical advisory in the production dependencies that
 * nobody has looked at yet.
 *
 * `npm audit --omit=dev --audit-level=high` cannot be the gate on its own:
 * Docusaurus is a production dependency, and it pins packages with advisories
 * that have no fix on the Docusaurus 3 line, so the plain command fails today
 * and would fail every release until upstream moves. Each of those advisories
 * is recorded in `audit-allowlist.json`, with the date by which it has to be
 * looked at again, and in the table under Known Dependency Advisories in
 * `docs/contributing.md`, which says what each one reaches.
 *
 * So, for every high or critical advisory the audit reports:
 *
 * - not on the list: it is new, and the run fails;
 * - on the list, its date passed: the review is overdue, and the run fails;
 * - on the list, in date: a warning, and the run passes.
 *
 * An entry the audit no longer reports is named as stale, for deletion, and
 * fails nothing. Moderate and low advisories are left to the periodic full
 * `npm audit` the contributing guide asks for.
 *
 * Node built-ins only, like `changelog-section.js`, and `npm audit` reads
 * `package-lock.json` rather than `node_modules`, so the release workflow runs
 * this before anything is installed.
 *
 * Usage: `node scripts/audit-gate.js`.
 */

const ROOT = path.join(__dirname, '..');
const ALLOWLIST = path.join(__dirname, 'audit-allowlist.json');
const GATED = new Set(['high', 'critical']);

/** The GHSA id at the end of an advisory URL, or the URL when it has none. */
function advisoryId(url) {
  const match = /GHSA(?:-[0-9a-z]{4}){3}$/i.exec(url || '');
  return match ? match[0] : url;
}

/**
 * Every advisory in an `npm audit --json` report, one per id. A package's
 * `via` lists advisories as objects and the vulnerable packages it depends on
 * as plain names; only the objects are advisories.
 */
function advisories(report) {
  const byId = new Map();
  for (const vuln of Object.values(report.vulnerabilities || {})) {
    for (const via of vuln.via || []) {
      if (typeof via !== 'object' || via === null) continue;
      const id = advisoryId(via.url);
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          package: via.name,
          severity: via.severity,
          title: via.title,
          url: via.url,
        });
      }
    }
  }
  return [...byId.values()];
}

/**
 * The verdict, as a pure function of the report, the allowlist and today's
 * date (`YYYY-MM-DD`). An entry's `until` is the last day it still holds.
 *
 * @returns {{ blocking: object[], warned: object[], stale: object[] }}
 *   `blocking` entries carry `reason`: 'new' or 'expired'.
 */
function judge(report, allowlist, today) {
  const listed = new Map(
    (allowlist.advisories || []).map((entry) => [entry.id, entry]),
  );
  const found = advisories(report);
  const blocking = [];
  const warned = [];
  for (const adv of found.filter((a) => GATED.has(a.severity))) {
    const entry = listed.get(adv.id);
    if (!entry) {
      blocking.push({ ...adv, reason: 'new' });
    } else if (today > entry.until) {
      blocking.push({ ...adv, until: entry.until, reason: 'expired' });
    } else {
      warned.push({ ...adv, until: entry.until });
    }
  }
  const seen = new Set(found.map((a) => a.id));
  const stale = [...listed.values()].filter((entry) => !seen.has(entry.id));
  return { blocking, warned, stale };
}

/** One line per advisory, as a GitHub annotation when running in Actions. */
function say(level, message) {
  const prefix = process.env.GITHUB_ACTIONS ? `::${level}::` : `${level}: `;
  process.stdout.write(`${prefix}${message}\n`);
}

function describe(adv) {
  return `${adv.package}: ${adv.title} (${adv.severity}, ${adv.url})`;
}

function runAudit() {
  const result = cp.spawnSync('npm', ['audit', '--omit=dev', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === 'win32',
  });
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    report = null;
  }
  // npm audit exits non-zero whenever it finds anything, so the exit code
  // says nothing; a report without `vulnerabilities` is the failure.
  if (!report || report.error || !report.vulnerabilities) {
    const detail = report && report.error ? report.error.summary : '';
    process.stderr.write(
      `audit-gate: npm audit gave no report. ${detail || result.stderr || ''}\n`,
    );
    return null;
  }
  return report;
}

function main() {
  const allowlist = JSON.parse(fs.readFileSync(ALLOWLIST, 'utf8'));
  const today = new Date().toISOString().slice(0, 10);
  const report = runAudit();
  // `exitCode` rather than `exit()` throughout: a pipe on macOS is written
  // asynchronously, and `exit()` would cut the report off.
  if (!report) {
    process.exitCode = 1;
    return;
  }
  const { blocking, warned, stale } = judge(report, allowlist, today);

  for (const adv of warned) {
    say('warning', `known until ${adv.until}: ${describe(adv)}`);
  }
  for (const entry of stale) {
    say(
      'notice',
      `${entry.id} (${entry.package}) is no longer reported; ` +
        'delete it from scripts/audit-allowlist.json.',
    );
  }
  for (const adv of blocking) {
    say(
      'error',
      adv.reason === 'new'
        ? `new advisory: ${describe(adv)}`
        : `review overdue since ${adv.until}: ${describe(adv)}`,
    );
  }

  if (blocking.length) {
    process.stdout.write(
      `\n${blocking.length} high or critical advisory(ies) block the ` +
        'release. Fix them, or record each one under Known Dependency ' +
        'Advisories in docs/contributing.md and in ' +
        'scripts/audit-allowlist.json with a review date.\n',
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `\nNo new high or critical advisory; ${warned.length} known.\n`,
  );
}

if (require.main === module) main();

module.exports = { advisoryId, advisories, judge };
