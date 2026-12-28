import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(resolve(root, 'dist/manifest.json'), 'utf8'));
const changelog = readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8');
const latest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(changelog);
if (!latest || latest[1] !== version) {
  throw new Error(
    `CHANGELOG.md latest version ${latest ? latest[1] : '(none)'} does not match packaged version ${version}.`
  );
}
const zipName = `cash-manager-v${version}.zip`;

const psQuote = (s) => `'${s.replace(/'/g, "''")}'`;
const distGlob = `${resolve(root, 'dist')}\\*`;
const destPath = resolve(root, zipName);

execFileSync(
  'powershell',
  [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path ${psQuote(distGlob)} -DestinationPath ${psQuote(destPath)} -Force`
  ],
  { stdio: 'inherit' }
);

console.log(`Created ${zipName}`);
