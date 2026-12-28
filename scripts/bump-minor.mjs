import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const changelogPath = resolve(root, 'CHANGELOG.md');

function readJson(relPath) {
  const fullPath = resolve(root, relPath);
  const raw = readFileSync(fullPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = raw.endsWith('\n') ? eol : '';
  const indentMatch = raw.match(/\n([ \t]+)"/);
  const indent = indentMatch ? indentMatch[1] : 2;
  return { fullPath, data: JSON.parse(raw), eol, trailingNewline, indent };
}

function writeJson({ fullPath, data, eol, trailingNewline, indent }) {
  const serialized = JSON.stringify(data, null, indent).replace(/\n/g, eol) + trailingNewline;
  writeFileSync(fullPath, serialized, 'utf8');
}

function todayIsoDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function readChangelog() {
  if (!existsSync(changelogPath)) {
    throw new Error('CHANGELOG.md is missing.');
  }
  const raw = readFileSync(changelogPath, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  return { raw, eol, text: raw.replace(/\r\n/g, '\n') };
}

function parseUnreleased(text) {
  const unreleasedMatch = /^## \[Unreleased\][ \t]*\n/m.exec(text);
  if (!unreleasedMatch) {
    throw new Error('CHANGELOG.md must start with a ## [Unreleased] section.');
  }

  const bodyStart = unreleasedMatch.index + unreleasedMatch[0].length;
  const rest = text.slice(bodyStart);
  const nextHeading = rest.search(/^## \[/m);
  if (nextHeading === -1) {
    throw new Error('CHANGELOG.md must have a dated version heading after ## [Unreleased].');
  }

  return {
    prefix: text.slice(0, unreleasedMatch.index),
    body: rest.slice(0, nextHeading),
    after: rest.slice(nextHeading)
  };
}

function requireUnreleasedNotes(text) {
  const { body } = parseUnreleased(text);
  if (!/^\s*[-*]\s+\S/m.test(body)) {
    throw new Error('CHANGELOG.md ## [Unreleased] has no notes. Add release notes before bumping the version.');
  }
  return body;
}

function promoteChangelog(nextVersion) {
  const { eol, text } = readChangelog();
  const { prefix, after } = parseUnreleased(text);
  const notes = requireUnreleasedNotes(text).replace(/^\n+/, '').replace(/\n+$/, '\n');
  const promoted =
    `${prefix}## [Unreleased]\n\n## [${nextVersion}] - ${todayIsoDate()}\n\n${notes}\n${after}`;
  const serialized = eol === '\n' ? promoted : promoted.replace(/\n/g, eol);
  writeFileSync(changelogPath, serialized, 'utf8');
}

function assertChangelogVersion(expectedVersion) {
  const { text } = readChangelog();
  const { body } = parseUnreleased(text);
  if (body.trim() !== '') {
    throw new Error('CHANGELOG.md ## [Unreleased] should be empty after a version bump.');
  }

  const latest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(text);
  if (!latest || latest[1] !== expectedVersion) {
    throw new Error(
      `CHANGELOG.md latest version ${latest ? latest[1] : '(none)'} does not match ${expectedVersion}.`
    );
  }
}

const manifest = readJson('src/extension/manifest.json');
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(manifest.data.version);
if (!match) {
  throw new Error(`Invalid semver version in src/extension/manifest.json: ${manifest.data.version}`);
}

const prevVersion = manifest.data.version;
const nextVersion = `${match[1]}.${Number(match[2]) + 1}.0`;

requireUnreleasedNotes(readChangelog().text);

manifest.data.version = nextVersion;
writeJson(manifest);

const pkg = readJson('package.json');
pkg.data.version = nextVersion;
writeJson(pkg);

if (existsSync(resolve(root, 'package-lock.json'))) {
  const lock = readJson('package-lock.json');
  lock.data.version = nextVersion;
  if (lock.data.packages && lock.data.packages['']) {
    lock.data.packages[''].version = nextVersion;
  }
  writeJson(lock);
}

promoteChangelog(nextVersion);
assertChangelogVersion(nextVersion);

console.log(`Bumped version: ${prevVersion} -> ${nextVersion}`);
console.log(`Promoted CHANGELOG.md Unreleased notes to ${nextVersion}`);
