/* Static interface rules from spec 9.2: banned classes, typed buttons, primitives instead of copied class constants, one brand name, banned phrases. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const files = dir => fs.readdirSync(path.join(root, dir), { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? files(path.posix.join(dir, entry.name)) : [path.posix.join(dir, entry.name)]);
const sources = files('src').filter(file => /\.(tsx?|css)$/.test(file))
  .map(file => ({ file, text: fs.readFileSync(path.join(root, file), 'utf8') }));
/** `file: first match` for every source file that matches. */
const matches = (pattern, except = []) => sources.filter(({ file }) => !except.includes(file))
  .flatMap(({ file, text }) => { const found = text.match(pattern); return found ? [`${file}: ${found[0]}`] : []; });

test('no arbitrary text sizes', () => {
  assert.deepEqual(matches(/\btext-\[/), []);
});

test('no glass, glow or backdrop blur', () => {
  assert.deepEqual(matches(/\b(?:glass|glow)\b|backdrop-blur/), []);
});

test('risk colours used as text are the -text tokens', () => {
  assert.deepEqual(matches(/\btext-(?:safe|warn|danger)(?![\w-])/), []);
});

test('text colours carry no opacity', () => {
  assert.deepEqual(matches(/\btext-(?:ink|brand|accent|paper|surface|rule|control|safe|warn|danger|unknown|white|black)(?:-[a-z0-9]+)*\/\d+/), []);
});

test('every <button> states its type', () => {
  const untyped = sources.filter(({ file }) => file.endsWith('.tsx')).flatMap(({ file, text }) => {
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const found = [];
    const visit = node => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(tree) === 'button'
        && !node.attributes.properties.some(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'type'))
        found.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
      ts.forEachChild(node, visit);
    };
    visit(tree);
    return found;
  });
  assert.deepEqual(untyped, []);
});

test('no copied class constants', () => {
  assert.deepEqual(matches(/\bconst (?:button|btn|field|input|control|controls|action|link|primary) = "[^"\n]*";/), []);
});

test('no rounded-lg, -xl, -2xl or -3xl', { todo: 'проходы 2–4' }, () => {
  assert.deepEqual(matches(/\brounded-(?:lg|xl|2xl|3xl)\b/), []);
});

test('<button> is written only inside src/components/ui/', { todo: 'проходы 2–4' }, () => {
  assert.deepEqual(matches(/<button\b/).filter(line => !line.startsWith('src/components/ui/')), []);
});

test('the brand name is written only in src/lib/site/config.ts', { todo: 'проходы 2–4' }, () => {
  // types.ts mentions the name in its doc comment and must stay unchanged (spec 9.3).
  assert.deepEqual(matches(/Wallet Checker/, ['src/lib/site/config.ts', 'src/lib/risk/types.ts']), []);
});

test('no template images and no motion import', () => {
  assert.deepEqual(matches(/images\/tpl|from ["']motion(?:\/[^"']*)?["']/), []);
  assert.equal(fs.existsSync(path.join(root, 'public/images/tpl')), false);
  const { dependencies = {}, devDependencies = {} } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal('motion' in { ...dependencies, ...devDependencies }, false);
});

test('no banned phrases', { todo: 'проходы 2–3' }, () => {
  assert.deepEqual(matches(/Войти через|Email<|Войди(?![а-яё])|Проверь /), []);
});

/* Pass 2 (spec 8): the rules above that are still todo for the whole tree already hold for the public pages and the report. */
const PASS2_COMPONENTS = ['SiteHeader', 'SiteFooter', 'AddressForm', 'HeroVisual', 'RecentChecks', 'Prose', 'LegalSections', 'Disclaimer', 'Hint',
  'RiskScale', 'EntitySection', 'Evidence', 'TronReportTransfers', 'TronTransferConflicts', 'PersonalMatches', 'ReportActions', 'ReportOwnerActions', 'SaveReport'];
const pass2 = ({ file }) => /^src\/app\/\[lang\]\/(?:\((?:site|report)\)\/|(?:error|not-found)\.tsx$)/.test(file)
  || PASS2_COMPONENTS.some(name => file === `src/components/${name}.tsx`)
  || /^src\/lib\/(?:i18n\/(?:ru|en|report|index)\.ts$|guides\/|site\/config\.ts$)/.test(file);
const pass2Matches = pattern => sources.filter(pass2)
  .flatMap(({ file, text }) => { const found = text.match(pattern); return found ? [`${file}: ${found[0]}`] : []; });

test('pass 2 covers its files', () => {
  assert.equal(sources.filter(pass2).filter(({ file }) => file.startsWith('src/components/')).length, PASS2_COMPONENTS.length);
});

test('pass 2: no rounded-lg, -xl, -2xl or -3xl', () => {
  assert.deepEqual(pass2Matches(/\brounded-(?:lg|xl|2xl|3xl)\b/), []);
});

test('pass 2: <button> only through ui/Button', () => {
  assert.deepEqual(pass2Matches(/<button\b/), []);
});

test('pass 2: the brand name comes from BRAND', () => {
  assert.deepEqual(pass2Matches(/Wallet Checker/), []);
});

test('pass 2: no banned phrases', () => {
  assert.deepEqual(pass2Matches(/Войти через|Email<|Войди(?![а-яё])|Проверь /), []);
});
