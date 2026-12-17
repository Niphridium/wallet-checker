/* Interface palette («Стеклянный пульт»): WCAG contrast of the text, fill and border pairs, `:root` equals palette.ts, hex colours only in the palette,
   brand is a fill, statuses follow the three-colour rule (docs/UI-RULES.ru.md). */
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
    // Tiles carry ink on the tint of their tone.
    ['ink', ['paper', 'surface', 'surface2', 'neutralTint', 'progressTint', 'warnTint', 'okBg', 'dangerTint', 'onNav']],
    ['inkSoft', ['paper', 'surface', 'surface2']],
    ['inkMute', ['paper', 'surface', 'surface2']],
    // brand is a fill: its text is brandInk; danger buttons and the critical pill carry white (surface) text.
    ['brandInk', ['brand', 'brandHover']],
    ['surface', ['danger', 'nav']],
    // The pills of the three-colour rule: gray, light orange (accent text), yellow, green, light red.
    ['neutralText', ['neutralTint', 'paper', 'surface']],
    ['accent', ['paper', 'surface', 'surface2', 'progressTint']],
    ['warnText', ['warnTint', 'paper', 'surface']],
    ['ok', ['okBg', 'paper', 'surface']],
    ['dangerText', ['dangerTint', 'paper', 'surface']],
    // The dark capsule and the dock: the current item on its chip, the others muted.
    ['onNav', ['nav', 'navChip']],
    ['navMuted', ['nav']],
  ]), []);
});

test('borders, dots and the focus ring reach 3:1', () => {
  assert.deepEqual(below(3, [
    ['control', ['paper', 'surface', 'surface2']],
    ['neutral', ['paper', 'surface']],
    ['warn', ['paper', 'surface', 'warnTint']],
    ['danger', ['paper', 'surface']],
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

test('node marks keep clear of the brand and status colours', () => {
  const taken = [PALETTE.brand, PALETTE.neutral, PALETTE.warn, PALETTE.ok, PALETTE.danger].map(color => color.toUpperCase());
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

/** Every `*_TONE` and `*Tone` map of src/: one colour per state, the same word the same colour everywhere (docs/UI-RULES.ru.md). */
test('statuses follow the three-colour rule', () => {
  const TONES = ['neutral', 'progress', 'attention', 'done', 'negative', 'critical'];
  const SAME = { open: 'neutral', in_work: 'progress', done: 'done', closed: 'done', live: 'done', succeeded: 'done',
    partial: 'attention', requested: 'attention', failed: 'negative', rejected: 'negative', archived: 'neutral', high: 'critical', medium: 'attention', low: 'neutral' };
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const maps = files('src').filter(file => /\.tsx?$/.test(file)).flatMap(file =>
    [...read(file).matchAll(/export const (\w+(?:_TONE|Tone)): Record<[^>]+> = \{([^}]*)\}/g)]
      .map(([, name, body]) => [`${file} ${name}`, [...body.matchAll(/(\w+): "(\w+)"/g)].map(([, key, tone]) => [key, tone])]));
  assert.ok(maps.length >= 8, `found ${maps.length} tone maps`);
  assert.deepEqual(maps.flatMap(([name, entries]) => entries
    .filter(([key, tone]) => !TONES.includes(tone) || (Object.hasOwn(SAME, key) && SAME[key] !== tone))
    .map(([key, tone]) => `${name}: ${key} → ${tone}`)), []);
});

/** Tailwind drops a class of a missing colour without a word: the blue, purple and pastel status colours must not come back. */
test('no class of a removed status colour', () => {
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const removed = /(?<![\w-])(?:bg|text|border|fill|stroke|ring|outline|decoration|shadow)-(?:safe|pick|t-(?:sun|rose|lilac|blue|mint)|brand-tint|unknown)(?![\w])/;
  assert.deepEqual(files('src').filter(file => /\.(?:tsx?|css)$/.test(file))
    .flatMap(file => { const found = read(file).match(removed); return found ? [`${file}: ${found[0]}`] : []; }), []);
});
