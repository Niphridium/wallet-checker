/* Interface palette («Стеклянный пульт»): WCAG contrast of the text, fill and border pairs, `:root` equals palette.ts, hex colours only in the palette, brand is a fill. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function load(file) {
  const { outputText } = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(require, fixture, fixture.exports);
  return fixture.exports;
}
const { PALETTE, GRAPH, CHART_SERIES, NODE_MARKS } = load('src/lib/ui/palette.ts');

function luminance(hex) {
  const digits = hex.slice(1).length === 3 ? [...hex.slice(1)].map(digit => digit + digit).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map(start => parseInt(digits.slice(start, start + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
/** Pairs below the threshold, as `colour/background ratio`. */
function below(minimum, pairs) {
  return pairs.flatMap(([color, backgrounds]) => backgrounds.map(background => [color, background]))
    .map(([color, background]) => [color, background, contrast(PALETTE[color], PALETTE[background])])
    .filter(([, , ratio]) => ratio < minimum)
    .map(([color, background, ratio]) => `${color}/${background} ${ratio.toFixed(2)}`);
}

test('text pairs reach 4.5:1', () => {
  assert.deepEqual(below(4.5, [
    ['ink', ['paper', 'surface', 'surface2', 'brandTint', 'safeTint', 'warnTint', 'dangerTint', 'unknownTint', 'onNav',
      'tSun', 'tRose', 'tLilac', 'tBlue', 'tMint', 'pickBg', 'okBg']],
    ['inkSoft', ['paper', 'surface', 'surface2']],
    ['inkMute', ['paper', 'surface', 'surface2']],
    // brand is a fill: its text is brandInk; danger buttons and the high-risk pill carry white (surface) text.
    ['brandInk', ['brand', 'brandHover']],
    ['surface', ['danger', 'nav']],
    ['accent', ['paper', 'surface', 'surface2', 'brandTint']],
    ['safeText', ['safeTint', 'paper', 'surface']],
    ['warnText', ['warnTint', 'paper', 'surface']],
    ['dangerText', ['dangerTint', 'paper', 'surface']],
    ['unknownText', ['unknownTint', 'paper', 'surface']],
    // The dark capsule and the dock: the current item on its chip, the others muted.
    ['onNav', ['nav', 'navChip']],
    ['navMuted', ['nav']],
    ['pick', ['pickBg', 'surface']],
    ['ok', ['okBg', 'paper', 'surface']],
  ]), []);
});

test('borders, dots and the focus ring reach 3:1', () => {
  assert.deepEqual(below(3, [
    ['control', ['paper', 'surface', 'surface2']],
    ['safe', ['paper', 'surface']],
    ['warn', ['paper', 'surface']],
    ['danger', ['paper', 'surface']],
    ['unknown', ['paper', 'surface']],
    ['ink', ['paper']],
    // The focus ring is accent on the page, on cards and on the dark capsule.
    ['accent', ['paper', 'surface', 'nav']],
  ]), []);
});

test('chart series and node marks reach 3:1 on surface, graph lines 3:1 on the canvas, node labels 4.5:1 on the node fill', () => {
  assert.deepEqual(CHART_SERIES.filter(color => contrast(color, PALETTE.surface) < 3), []);
  assert.deepEqual(Object.entries(NODE_MARKS).filter(([, color]) => contrast(color, PALETTE.surface) < 3), []);
  assert.deepEqual(['edge', 'nodeBorder', 'outflow', 'entity'].filter(key => contrast(GRAPH[key], GRAPH.canvas) < 3), []);
  assert.ok(contrast(GRAPH.label, GRAPH.nodeFill) >= 4.5);
});

test('node marks keep clear of the brand and risk colours', () => {
  const taken = [PALETTE.brand, PALETTE.safe, PALETTE.warn, PALETTE.danger, PALETTE.unknown].map(color => color.toUpperCase());
  assert.deepEqual(Object.entries(NODE_MARKS).filter(([, color]) => taken.includes(color.toUpperCase())), []);
});

test('brand is a fill: no text-brand, text-brand-hover or brand text colour anywhere in src/', () => {
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const pattern = /\btext-brand(?:-hover)?(?![\w-])|(?<![\w-])color:\s*(?:var\(--brand(?:-hover)?\)|PALETTE\.brand(?:Hover)?\b)/;
  assert.deepEqual(files('src').filter(file => /\.(?:tsx?|css)$/.test(file))
    .flatMap(file => { const found = read(file).match(pattern); return found ? [`${file}: ${found[0]}`] : []; }), []);
});

test(':root in globals.css holds exactly the palette', () => {
  const block = read('src/app/globals.css').match(/^:root\s*\{([^}]*)\}/m)[1];
  const declared = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]+)\s*;/g)]
    .map(([, name, value]) => [name, value.toUpperCase()]));
  const expected = Object.fromEntries(Object.entries(PALETTE)
    .map(([key, value]) => [key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()).replace(/\d+/g, digits => '-' + digits), value.toUpperCase()]));
  assert.deepEqual(declared, expected);
});

test('hex colours in src/ appear only in palette.ts and globals.css', () => {
  const allowed = new Set(['src/lib/ui/palette.ts', 'src/app/globals.css', 'src/app/icon.svg']);
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const hex = /(?<![&\w])#(?:[0-9a-fA-F]{3}){1,2}(?![\w-])/;
  assert.deepEqual(files('src').filter(file => !allowed.has(file) && hex.test(read(file))), []);
});

test('workspace files of pass 3 carry no hex colours (the old radar used fallbacks)', () => {
  const hex = /(?<![&\w])#(?:[0-9a-fA-F]{3}){1,2}(?![\w-])/;
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const workspace = [
    ...files('src/app/[lang]/(workspace)').filter(file => !file.includes('/report/')),
    ...['WorkspaceShell', 'Account', 'CasesWorkspace', 'ui/MoreMenu', 'ui/ConfirmDialog'].map(name => `src/components/${name}.tsx`),
    ...files('src/programs/relay/inbox'), ...files('src/programs/graph/radar'), 'src/core/tasks/TaskList.tsx',
  ];
  assert.ok(workspace.includes('src/programs/graph/radar/RadarCard.tsx'));
  assert.deepEqual(workspace.filter(file => hex.test(read(file))), []);
});
