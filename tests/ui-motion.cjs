/* Motion layer (redesign-spec 3.8, «Движение»): the numbers of src/lib/ui/motion.ts, and the rules motion.css keeps —
   only transform and opacity move, every movement waits for prefers-reduced-motion: no-preference, nothing hides content. */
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
const { MOTION, magnetOffset, flipTransform, springStep, springAtRest, tiltTarget, holdProgress, menuOrigin } = load('src/lib/ui/motion.ts');
const css = read('src/app/motion.css');
const button = { left: 100, top: 100, width: 120, height: 48 };

test('magnet: a pointer beyond the reach leaves the button in place', () => {
  const { reach } = MOTION.magnet;
  assert.deepEqual(magnetOffset(button, 100 - reach, 124), { x: 0, y: 0 });
  assert.deepEqual(magnetOffset(button, 220 + reach + 1, 124), { x: 0, y: 0 });
  assert.deepEqual(magnetOffset(button, 160, 148 + reach), { x: 0, y: 0 });
});

test('magnet: the button moves toward the pointer, weaker with distance, never past the limit', () => {
  const { max } = MOTION.magnet;
  assert.deepEqual(magnetOffset(button, 160, 124), { x: 0, y: 0 }, 'the centre pulls nowhere');
  const inside = magnetOffset(button, 180, 130), near = magnetOffset(button, 240, 124), far = magnetOffset(button, 270, 124);
  assert.ok(inside.x > 0 && inside.y > 0);
  assert.ok(near.x > far.x && far.x > 0, `${near.x} > ${far.x} > 0`);
  for (const [x, y] of [[100, 100], [220, 148], [219, 101], [40, 124], [283, 124], [160, 40]]) {
    const offset = magnetOffset(button, x, y);
    assert.ok(Math.abs(offset.x) <= max && Math.abs(offset.y) <= max, `${x},${y}: ${offset.x},${offset.y}`);
  }
  const left = magnetOffset(button, 110, 124), right = magnetOffset(button, 210, 124);
  assert.equal(left.x, -right.x);
});

test('flip: the transform draws the new box where the old one was', () => {
  assert.equal(flipTransform({ left: 4, top: 4, width: 80, height: 44 }, { left: 100, top: 4, width: 120, height: 44 }), 'translate(-96px, 0px) scale(0.667, 1)');
  assert.equal(flipTransform(button, button), 'translate(0px, 0px) scale(1, 1)');
  assert.equal(flipTransform(button, { ...button, width: 0 }), 'translate(0px, 0px) scale(1, 1)', 'a hidden box does not divide by zero');
});

test('spring: reaches the target and rests there, also after a long frame', () => {
  for (const dt of [1 / 120, 1 / 60, 1 / 30, 0.4]) {
    let state = { value: 0, velocity: 0 }, peak = 0;
    for (let frame = 0; frame < 600 && !springAtRest(state.value, state.velocity, 4); frame += 1) {
      state = springStep(state.value, state.velocity, 4, dt);
      assert.ok(Number.isFinite(state.value));
      peak = Math.max(peak, state.value);
    }
    assert.ok(springAtRest(state.value, state.velocity, 4), `dt ${dt}: ${state.value}`);
    assert.ok(peak < 4 * 1.35, `dt ${dt}: overshoot ${peak}`);
  }
});

test('tilt: sideways movement leans around the vertical axis, a fast pointer stops at the limit', () => {
  const { max } = MOTION.tilt;
  assert.deepEqual(tiltTarget(0, 0), { x: 0, y: 0 });
  const right = tiltTarget(0.5, 0), up = tiltTarget(0, -0.5);
  assert.ok(right.y > 0 && right.x === 0);
  assert.ok(up.x > 0 && up.y === 0);
  assert.deepEqual(tiltTarget(40, -40), { x: max, y: max });
  assert.deepEqual(tiltTarget(-40, 40), { x: -max, y: -max });
  assert.ok(max <= 6, 'a tile leans a few degrees, the text stays readable');
  assert.ok(Math.abs(tiltTarget(1, 0).y) >= 3, 'an ordinary sweep of the mouse, 1 px a millisecond, is enough to see');
});

test('hold: the share of the hold runs from 0 to 1', () => {
  assert.equal(holdProgress(1000, 900), 0);
  assert.equal(holdProgress(1000, 1000 + MOTION.holdMs / 2), 0.5);
  assert.equal(holdProgress(1000, 1000 + MOTION.holdMs * 3), 1);
  assert.ok(MOTION.holdMs >= 600 && MOTION.holdMs <= 1200, 'long enough to stop a stray click, short enough not to annoy');
});

test('menu: it grows from the centre of its trigger, kept inside the menu', () => {
  const menu = { left: 744, top: 60, width: 256, height: 0 };
  assert.equal(menuOrigin({ left: 914, top: 10, width: 86, height: 44 }, menu), '213px 0px');
  assert.equal(menuOrigin({ left: 1200, top: 10, width: 44, height: 44 }, menu), '256px 0px');
  assert.equal(menuOrigin({ left: 0, top: 10, width: 44, height: 44 }, menu), '0px 0px');
});

/** Top-level blocks of the stylesheet: `{ head, body }`, comments removed. */
function blocks(text) {
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = [];
  let depth = 0, start = 0, head = '';
  for (let index = 0; index < clean.length; index += 1) {
    if (clean[index] === '{') {
      if (depth === 0) { head = clean.slice(start, index).trim(); start = index + 1; }
      depth += 1;
    } else if (clean[index] === '}') {
      depth -= 1;
      if (depth === 0) { found.push({ head, body: clean.slice(start, index) }); start = index + 1; }
    }
  }
  assert.equal(depth, 0, 'braces are balanced');
  return found;
}
const top = blocks(css);
const MOVED = ['transform', 'translate', 'scale', 'opacity'];

test('motion.css: keyframes change only transform, its parts and opacity', () => {
  const frames = top.filter(block => block.head.startsWith('@keyframes'));
  assert.ok(frames.length >= 8, String(frames.length));
  for (const { head, body } of frames) {
    const properties = [...body.matchAll(/([\w-]+)\s*:/g)].map(match => match[1]).filter(name => name !== 'animation-timing-function');
    assert.deepEqual(properties.filter(name => !MOVED.includes(name)), [], head);
  }
});

test('motion.css: transitions name their properties, and only colours join transform and opacity', () => {
  assert.doesNotMatch(css, /transition(?:-property)?\s*:\s*all\b/);
  const colours = ['color', 'background-color', 'border-color', 'filter'];
  for (const [, value] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/transition\s*:\s*([^;]+);/g)) {
    if (value.trim() === 'none') continue;
    const names = value.split(/,(?![^(]*\))/).map(part => part.trim().split(/\s+/)[0]);
    assert.deepEqual(names.filter(name => !MOVED.includes(name) && !colours.includes(name)), [], value);
  }
});

test('motion.css: every animation and every moving transition waits for prefers-reduced-motion: no-preference', () => {
  for (const { head, body } of top) {
    if (head.startsWith('@keyframes') || /prefers-reduced-motion:\s*no-preference/.test(head)) continue;
    assert.doesNotMatch(body, /\banimation(?:-name)?\s*:|\btransition\s*:/, head);
  }
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.wc-handoff-out\s*\{\s*display: none;/, 'without motion the leaving skeleton is not drawn');
});

test('motion.css: nothing starts hidden — only the fills that are decoration rest at opacity 0', () => {
  const resting = top.filter(({ head, body }) => !head.startsWith('@') && /opacity:\s*0\b/.test(body)).map(({ head }) => head);
  assert.deepEqual(resting, ['.wc-progress']);
  // Entrances run from a keyframe: with animations off, or before they start, the element is in its final, visible state.
  for (const name of ['wc-fade-in', 'wc-pop']) {
    const frames = top.find(block => block.head === `@keyframes ${name}`);
    assert.ok(frames && /^\s*from\s*\{[^}]*\}\s*$/.test(frames.body), name);
  }
});

test('the hold button and its fill share one duration', () => {
  assert.match(read('src/components/ui/HoldButton.tsx'), /"--hold-ms": `\$\{MOTION\.holdMs\}ms`/);
  assert.match(css, /transition: transform var\(--hold-ms, 800ms\) linear;/);
  assert.equal(MOTION.holdMs, 800, 'the fallback in motion.css equals MOTION.holdMs');
});

test('a confirmation in red is held: every danger ConfirmDialog names the language of its hint', () => {
  const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
  const found = [];
  for (const file of files('src').filter(name => name.endsWith('.tsx'))) {
    const text = read(file), tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    (function visit(node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(tree) === 'ConfirmDialog') {
        const names = node.attributes.properties.filter(ts.isJsxAttribute).map(attribute => attribute.name.getText(tree));
        const tone = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'tone');
        const primary = tone?.initializer?.getText(tree) === '"primary"';
        found.push({ file, primary, lang: names.includes('lang') });
      }
      ts.forEachChild(node, visit);
    })(tree);
  }
  assert.ok(found.filter(item => !item.primary).length >= 8, String(found.length));
  assert.deepEqual(found.filter(item => !item.primary && !item.lang).map(item => item.file), []);
});

test('glide, magnet and tilt are opt-in marks the primitives set', () => {
  assert.match(read('src/components/ui/Tabs.tsx'), /<GlidePlate as="li" watch=\{shown\}/);
  assert.match(read('src/components/WorkspaceShell.tsx'), /<GlidePlate as="li" watch=\{shown\} className="rounded-full bg-nav-chip" \/>/);
  assert.match(read('src/components/ui/Button.tsx'), /data-magnetic=\{magnetic\(variant, fullWidth\)\}/);
  assert.match(read('src/components/ui/Tile.tsx'), /data-tilt=""/);
  assert.match(read('src/app/[lang]/layout.tsx'), /<MotionRoot \/>/);
});
