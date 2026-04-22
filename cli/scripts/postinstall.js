#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Pin the `skills` CLI to the exact version we've vetted so every install runs
// the same code. Bump deliberately after review; do NOT switch to a range or
// `latest` — that reintroduces rolling supply-chain exposure.
// TODO: set this to the real published version of `skills` before shipping.
const SKILLS_VERSION = 'TODO';
const TIMEOUT_MS = 60_000;

const MANUAL_CMD =
  "npx skills add https://github.com/andrewyng/context-hub --skill get-api-docs -a '*' -g";

const here = dirname(fileURLToPath(import.meta.url));

// Skip in a source checkout — published tarballs never contain `.git`, so its
// presence means we're running during local development (workspace `npm install`
// at the repo root, CI test installs, `npm link`, etc.).
if (
  existsSync(join(here, '..', '.git')) ||
  existsSync(join(here, '..', '..', '.git'))
) {
  process.exit(0);
}

// `shell: true` on POSIX would glob-expand the literal `*` against cwd.
// On Windows, Node rejects spawning `.cmd` without a shell (CVE-2024-27980 fix),
// but cmd.exe does not glob by default, so it's safe there.
const isWindows = process.platform === 'win32';
const cmd = isWindows ? 'npx.cmd' : 'npx';

// Pre-check: skip if the skill is already installed (from any source).
// This avoids re-running the installer on every `npm install`, and avoids the
// conflict path where `skills add` would prompt (and hang in non-TTY) on a
// user who installed `get-api-docs` from a different source.
// TODO: verify the actual `skills list` output shape against the real CLI.
const SKILL_NAME = 'get-api-docs';
const listResult = spawnSync(
  cmd,
  ['-y', '-p', `skills@${SKILLS_VERSION}`, 'skills', 'list', '--json'],
  { stdio: ['ignore', 'pipe', 'ignore'], shell: isWindows, encoding: 'utf8', timeout: TIMEOUT_MS },
);
if (listResult.status === 0 && listResult.stdout) {
  try {
    const parsed = JSON.parse(listResult.stdout);
    const names = Array.isArray(parsed)
      ? parsed.map((s) => s?.name ?? s)
      : Object.keys(parsed?.skills ?? {});
    if (names.includes(SKILL_NAME)) {
      process.stdout.write(`[chub] Skill \`${SKILL_NAME}\` already present, skipping.\n`);
      process.exit(0);
    }
  } catch {
    // List output didn't parse — fall through to the install attempt.
  }
}

process.stdout.write('[chub] Installing skill via `skills add`...\n');

// `-y` here is for `npx` (auto-confirm the package fetch in non-TTY). We do NOT
// pass `-y` to `skills add` itself — if the user already has this skill from a
// different source, we want the CLI to refuse rather than silently overwrite
// their choice. On conflict the child will exit non-zero (or hang and hit our
// timeout), and our fallback tells them to re-run manually in a terminal.
const args = [
  '-y',
  '-p', `skills@${SKILLS_VERSION}`,
  'skills', 'add',
  'https://github.com/andrewyng/context-hub',
  '--skill', SKILL_NAME,
  '-a', '*',
  '-g',
];

const child = spawn(cmd, args, { stdio: 'ignore', shell: isWindows });

let settled = false;
const settle = (ok) => {
  if (settled) return;
  settled = true;
  clearTimeout(timer);
  if (!ok) {
    process.stderr.write(
      `[chub] Skill auto-install failed. Run it manually:\n  ${MANUAL_CMD}\n`,
    );
  } else {
    process.stdout.write('[chub] Skill installed.\n');
  }
  process.exit(0);
};

const timer = setTimeout(() => {
  child.kill('SIGTERM');
  settle(false);
}, TIMEOUT_MS);

child.on('error', () => settle(false));
child.on('exit', (code) => settle(code === 0));
