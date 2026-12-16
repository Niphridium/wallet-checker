/* Supply chain (S1-9; 00-security.md, C-31): the runtime packages are exactly this list, and CI installs them without
   running install scripts. A new package needs an ADR and a line here with its reason. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const ALLOWED = {
  '@react-pdf/renderer': 'PDF of reports and case dossiers',
  '@supabase/supabase-js': 'sign-in, second factor and the database',
  bs58: 'TRON address encoding',
  cytoscape: 'graph canvas',
  'fast-xml-parser': 'the OFAC SDN file',
  fflate: 'OFAC archive and case packages',
  'lucide-react': 'icons',
  motion: 'interface motion; pass 2 of the redesign removes it',
  next: 'the framework',
  react: 'the framework',
  'react-dom': 'the framework',
  'server-only': 'keeps server modules out of the browser bundle',
  'write-excel-file': 'XLSX downloads',
  zod: 'input validation',
};

test('runtime dependencies are exactly the allowed list', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), Object.keys(ALLOWED).sort());
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.deepEqual(lock.packages[''].dependencies, pkg.dependencies, 'package-lock.json matches package.json');
  console.log(`dependencies: ${Object.keys(pkg.dependencies).length} runtime, ${Object.keys(pkg.devDependencies).length} development`);
});

test('CI installs packages without their install scripts', () => {
  const ci = fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8');
  const installs = ci.match(/\bnpm (?:ci|install|i)\b[^\n]*/g) ?? [];
  assert.deepEqual(installs, ['npm ci --ignore-scripts']);
});
