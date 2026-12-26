import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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

const manifest = readJson('src/extension/manifest.json');
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(manifest.data.version);
if (!match) {
  throw new Error(`Invalid semver version in src/extension/manifest.json: ${manifest.data.version}`);
}

const prevVersion = manifest.data.version;
const nextVersion = `${match[1]}.${Number(match[2]) + 1}.0`;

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

console.log(`Bumped version: ${prevVersion} -> ${nextVersion}`);
