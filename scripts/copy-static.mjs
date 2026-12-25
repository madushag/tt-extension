import { cpSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

cpSync(resolve(root, 'src/extension'), resolve(root, 'dist'), { recursive: true });
