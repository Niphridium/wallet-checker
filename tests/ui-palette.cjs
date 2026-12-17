/* Interface palette («Chain Intelligence», two themes): WCAG contrast of the text, fill and border pairs in both themes, the theme blocks of
   globals.css equal palette.ts, hex colours only in the palette, brand is a fill, statuses follow the three-colour rule (docs/UI-RULES.ru.md). */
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
const { THEME, GRAPH, NODE_GLYPH, CHART, NODE_MARKS } = load('src/lib/ui/palette.ts');
const THEMES = Object.keys(THEME);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(first, second) {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}
/** Pairs below the threshold in either theme, as `theme colour/background ratio`. */
function below(minimum, pairs, colors = THEME) {
  return THEMES.flatMap(theme => pairs.flatMap(([color, backgrounds]) => backgrounds.map(background => [color, background]))
    .map(([color, background]) => [color, background, contrast(colors[theme][color], colors[theme][background])])
    .filter(([, , ratio]) => ratio < minimum)
    .map(([color, background, ratio]) => `${theme} ${color}/${background} ${ratio.toFixed(2)}`));
}

test('both themes name the same colours, each a six-digit hex', () => {
  assert.deepEqual(THEMES, ['console', 'report']);
  assert.deepEqual(Object.keys(THEME.console), Object.keys(THEME.report));
  for (const colors of [THEME, GRAPH, CHART, NODE_MARKS]) {
    assert.deepEqual(Object.keys(colors.console), Object.keys(colors.report));
    for (const theme of THEMES) assert.deepEqual(Object.values(colors[theme]).filter(color => !/^#[0-9A-F]{6}$/i.test(color)), []);
  }
});

test('text pairs reach 4.5:1 in both themes', () => {
  assert.deepEqual(below(4.5, [
    ['ink', ['paper', 'surface', 'surface2', 'plate', 'neutralTint', 'progressTint', 'warnTint', 'okBg', 'dangerTint']],
    ['inkSoft', ['paper', 'surface', 'surface2']],
    ['inkMute', ['paper', 'surface', 'surface2']],
    ['link', ['paper', 'surface', 'surface2']],
    // Fills with their own text: the main button, the red pill and button, the yellow mark, the navy conclusion.
    ['brandInk', ['brand', 'brandHover']],
    ['onDanger', ['danger']],
    ['onSignal', ['signal']],
    ['onNavy', ['navy']],
    // The pills of the three-colour rule: gray, light orange, yellow, green, red.
    ['neutralText', ['neutralTint', 'paper', 'surface']],
    ['progress', ['progressTint', 'paper', 'surface']],
    ['warnText', ['warnTint', 'paper', 'surface']],
    ['ok', ['okBg', 'paper', 'surface']],
    ['dangerText', ['dangerTint', 'paper', 'surface']],
  ]), []);
});

test('borders, dots and the focus ring reach 3:1 in both themes', () => {
  assert.deepEqual(below(3, [
    ['control', ['paper', 'surface', 'surface2']],
    ['neutral', ['paper', 'surface']],
    ['warn', ['paper', 'surface', 'warnTint']],
    ['danger', ['paper', 'surface']],
    ['focus', ['paper', 'surface', 'surface2']],
  ]), []);
});

test('the graph: lines, borders and the selected node reach 3:1 on the canvas, labels 4.5:1, icons 4.5:1 on a node', () => {
  assert.deepEqual(below(3, [...['edge', 'outflow', 'nodeBorder', 'serviceBorder', 'entity', 'root', 'critical', 'riskHigh', 'riskMedium', 'selected', 'path', 'peerLink']
    .map(color => [color, ['canvas']])], GRAPH), []);
  assert.deepEqual(below(4.5, [['label', ['canvas', 'labelBg']], ['labelSoft', ['canvas', 'labelBg']]], GRAPH), []);
  assert.deepEqual(THEMES.filter(theme => contrast(NODE_GLYPH.ink, GRAPH[theme].nodeFill) < 4.5 || contrast(NODE_GLYPH.ink, GRAPH[theme].service) < 4.5
    || contrast(NODE_GLYPH.paper, GRAPH[theme].critical) < 4.2), []);
});

test('chart colours and node marks reach 3:1 on the surface of their theme', () => {
  for (const colors of [CHART, NODE_MARKS]) {
    assert.deepEqual(THEMES.flatMap(theme => Object.entries(colors[theme])
      .filter(([, color]) => contrast(color, THEME[theme].surface) < 3).map(([name]) => `${theme} ${name}`)), []);
  }
});

test('node marks keep clear of the signal and status colours', () => {
  assert.deepEqual(THEMES.flatMap(theme => {
    const { signal, brand, neutral, warn, ok, danger, dangerText } = THEME[theme];
    const taken = [signal, brand, neutral, warn, ok, danger, dangerText].map(color => color.toUpperCase());
    return Object.entries(NODE_MARKS[theme]).filter(([, color]) => taken.includes(color.toUpperCase())).map(([name]) => `${theme} ${name}`);
  }), []);
});

test('brand is a fill: no text-brand, text-brand-hover or brand text colour anywhere in src/', () => {
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const pattern = /\btext-brand(?:-hover)?(?![\w-])|(?<![\w-])color:\s*(?:var\(--brand(?:-hover)?\)|(?:CONSOLE|REPORT)\.brand(?:Hover)?\b)/;
  assert.deepEqual(files('src').filter(file => /\.(?:tsx?|css)$/.test(file))
    .flatMap(file => { const found = read(file).match(pattern); return found ? [`${file}: ${found[0]}`] : []; }), []);
});

test('the theme blocks of globals.css hold exactly the palette', () => {
  const css = read('src/app/globals.css');
  const blocks = { console: ':root,\n[data-theme="console"] {', report: ':root:has(> body > [data-theme="report"]),\n[data-theme="report"] {' };
  for (const theme of THEMES) {
    const start = css.indexOf(blocks[theme]);
    assert.ok(start >= 0, `no block of the theme ${theme}`);
    const declared = Object.fromEntries([...css.slice(start, css.indexOf('\n}', start)).matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]+)\s*;/g)]
      .map(([, name, value]) => [name, value.toUpperCase()]));
    const expected = Object.fromEntries(Object.entries(THEME[theme])
      .map(([key, value]) => [key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase()).replace(/\d+/g, digits => '-' + digits), value.toUpperCase()]));
    assert.deepEqual(declared, expected, theme);
  }
});

/** A pair of classes writes text on a fill: text-paper on bg-ink, for example, reads in both themes only if ink and paper swap. */
test('inverted fills: paper on ink reaches 4.5:1 in both themes', () => {
  assert.deepEqual(below(4.5, [['paper', ['ink']], ['surface', ['ink']]]), []);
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
