import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packagePath = path.join(root, 'package.json');
const pkg = JSON.parse(await fs.readFile(packagePath, 'utf8'));
pkg.scripts = pkg.scripts || {};
pkg.scripts.postinstall = 'node scripts/patch-xeokit-glb-fidelity.mjs';
pkg.scripts['test:xeokit-glb-fidelity'] = 'node --test scripts/patch-xeokit-glb-fidelity.test.mjs';
await fs.writeFile(packagePath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
console.info('[HCI] package.json updated. Existing scripts and dependencies were preserved.');
console.info('[HCI] postinstall now patches the xeokit 2.6.114 runtime distribution bundles.');
