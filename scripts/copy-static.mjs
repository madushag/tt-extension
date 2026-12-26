import { cpSync, copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

cpSync(resolve(root, 'src/extension'), resolve(root, 'dist'), { recursive: true });
copyFileSync(resolve(root, 'LICENSE'), resolve(root, 'dist/LICENSE'));
copyFileSync(resolve(root, 'USER_GUIDE.md'), resolve(root, 'dist/USER_GUIDE.md'));
copyFileSync(resolve(root, 'PRIVACY.md'), resolve(root, 'dist/PRIVACY.md'));
copyFileSync(resolve(root, 'README.md'), resolve(root, 'dist/README.md'));
cpSync(resolve(root, 'screenshots'), resolve(root, 'dist/screenshots'), { recursive: true });
