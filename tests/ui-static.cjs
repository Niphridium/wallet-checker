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

test('Tailwind sees every class: one glued to ${…} is also written with a space after it somewhere', () => {
  const glued = sources.flatMap(({ file, text }) => [...text.matchAll(/className=\{`([^`]*)/g)]
    .flatMap(([, list]) => [...list.matchAll(/(?:^|\s)([^\s$`"'{}]*[^\s$`"'{}-])\$\{/g)].map(([, name]) => ({ file, name }))));
  const seen = new Set(sources.flatMap(({ text }) => text.match(/(?<=[\s"'`])[^\s"'`$]+(?=[\s"'`])/g) ?? []));
  assert.ok(glued.length, "the pattern still finds the templates it reads");
  assert.deepEqual(glued.filter(({ name }) => !seen.has(name)).map(({ file, name }) => `${file}: ${name}`), []);
});

test('no rounded-lg, -xl, -2xl or -3xl', () => {
  assert.deepEqual(matches(/\brounded-(?:lg|xl|2xl|3xl)\b/), []);
});

test('<button> is written only inside src/components/ui/', () => {
  assert.deepEqual(matches(/<button\b/).filter(line => !line.startsWith('src/components/ui/')), []);
});

test('a flex link breaks a long name with wrap-anywhere, not break-words', () => {
  // break-words leaves a flex link as wide as its longest word: a title without spaces would widen a phone page.
  const found = sources.filter(({ file }) => file.endsWith('.tsx')).flatMap(({ file, text }) => {
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const lines = [];
    const visit = node => {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && /^(?:a|Link)$/.test(node.tagName.getText(tree))) {
        const className = node.attributes.properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(tree) === 'className');
        const value = className?.initializer?.getText(tree) ?? '';
        if (/(?<![\w-])(?:inline-)?flex(?![\w-])/.test(value) && /\bbreak-words\b/.test(value))
          lines.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
    return lines;
  });
  assert.deepEqual(found, []);
});

test('the brand name is written only in src/lib/site/config.ts', () => {
  // types.ts mentions the name in its doc comment and must stay unchanged (spec 9.3).
  assert.deepEqual(matches(/Wallet Checker/, ['src/lib/site/config.ts', 'src/lib/risk/types.ts']), []);
});

/** Literals that start with «wallet-» and stay: stored data and labels depend on them, so a rename would orphan what browsers and databases keep. */
const KEPT_WALLET_NAMES = {
  'wallet-checker.transfer-table.v1': 'localStorage key of the transfer table view',
  'wallet-checker:case-draft:v1:': 'localStorage key of unsaved case drafts',
  'wallet-check-snapshots': 'local folder of public checks when Supabase is not set',
  'wallet-lists-changed': 'browser event between the list widgets of one page',
  'wallet-transaction-analysis/save-key/v1': 'HKDF label of the key of saved transaction analyses',
  'wallet-transaction-analysis/v1': 'digest label of saved transaction analyses',
};

test('downloads are named nexus-…; a literal that starts with wallet- is a kept key or label', () => {
  const found = [], seen = new Set();
  for (const { file, text } of sources.filter(({ file }) => /\.tsx?$/.test(file))) {
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    (function visit(node) {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
        // A download name is a whole literal (`download`, downloadBlob) or follows filename= in a Content-Disposition header.
        const name = node.text.startsWith('wallet-') ? node.text : /filename="?(wallet-[^"]*)/.exec(node.text)?.[1];
        if (name !== undefined && Object.hasOwn(KEPT_WALLET_NAMES, name)) seen.add(name);
        else if (name !== undefined) found.push(`${file}: ${name}`);
      }
      ts.forEachChild(node, visit);
    })(tree);
  }
  assert.deepEqual(found, []);
  assert.deepEqual(Object.keys(KEPT_WALLET_NAMES).filter(name => !seen.has(name)), [], 'every kept name is still in use');
});

test('no template images and no motion import', () => {
  assert.deepEqual(matches(/images\/tpl|from ["']motion(?:\/[^"']*)?["']/), []);
  assert.equal(fs.existsSync(path.join(root, 'public/images/tpl')), false);
  const { dependencies = {}, devDependencies = {} } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal('motion' in { ...dependencies, ...devDependencies }, false);
});

test('no banned phrases', () => {
  assert.deepEqual(matches(/Войти через|Email<|Войди(?![а-яё])|Проверь /), []);
});

/* Pass 3 (workspace, spec 8): the parts of the todo checks above that this pass finished, enforced for its files. */
const pass3Components = ['WorkspaceShell', 'WorkspaceSearch', 'WorkspacePage', 'ui/MoreMenu', 'ui/ConfirmDialog', 'OwnerOnly',
  'Account', 'AddressEntities', 'AddressHistory', 'AnalysisHistory', 'AssistantWorkspace', 'BatchChecks',
  'BitcoinOutputReview', 'CasesPage', 'CasesWorkspace', 'EntityLabelReview', 'FundSources', 'GraphLibraryOverview', 'GraphLibraryThumbnail',
  'MonitoringCoverage', 'NamedLists', 'NewAnalysisForm', 'PersonalLists',
  'PersonalListsPanel', 'ReportInvestigationLinks', 'SavedRiskReports', 'SourceAnalysis', 'TransactionAnalysisForm',
  'TransferDecisionForm', 'WalletBlockAction'].map(name => `src/components/${name}.tsx`);
// The screens of src/core and src/programs (waves C1, C2, G1: the journal, «Входящие», the desk) follow the same rules.
const pass3 = sources.filter(({ file }) => pass3Components.includes(file) || /^src\/components\/Case[A-Z]\w*\.tsx$/.test(file)
  || /^src\/(?:core|programs\/[a-z]+)\/[a-z-]+\/[A-Z]\w*\.tsx$/.test(file)
  || (file.startsWith('src/app/[lang]/(workspace)/') && !file.includes('/report/'))
  || ['src/programs/graph/nav.ts', 'src/programs/relay/nav.ts', 'src/shared/nav.ts', 'src/lib/cases/workspace-text.ts', 'src/lib/analysis/modes.ts'].includes(file));
const pass3Matches = pattern => pass3.flatMap(({ file, text }) => { const found = text.match(pattern); return found ? [`${file}: ${found[0]}`] : []; });

test('pass 3 covers the workspace files it names', () => {
  assert.ok(pass3.length >= 60, String(pass3.length));
  for (const file of ['src/components/WorkspaceShell.tsx', 'src/components/CasesWorkspace.tsx', 'src/components/CaseDeepChecks.tsx',
    'src/app/[lang]/(workspace)/radar/page.tsx', 'src/app/[lang]/(workspace)/nav.ts', 'src/programs/graph/nav.ts', 'src/programs/relay/nav.ts',
    'src/app/[lang]/(workspace)/inbox/page.tsx', 'src/core/tasks/TaskList.tsx', 'src/programs/relay/inbox/TaskScreen.tsx',
    'src/programs/graph/radar/RadarAddresses.tsx', 'src/programs/graph/radar/RadarCard.tsx'])
    assert.ok(pass3.some(source => source.file === file), file);
});

test('guests see SignInPrompt: no «Войти через» anywhere', () => {
  assert.deepEqual(matches(/Войти через|Sign in through your account/), []);
});

test('the account screen uses the polite form and plain field names', () => {
  const account = sources.find(({ file }) => file === 'src/components/Account.tsx').text;
  assert.doesNotMatch(account, /Проверь |Войди(?![а-яё])|Email</);
});

test('workspace shell, case workspace and case texts take the brand name from config', () => {
  for (const file of ['src/components/WorkspaceShell.tsx', 'src/components/CasesWorkspace.tsx', 'src/lib/cases/workspace-text.ts'])
    assert.doesNotMatch(sources.find(source => source.file === file).text, /Wallet Checker/, file);
});

test('pass 3 files write buttons only through the Button primitive', () => {
  assert.deepEqual(pass3Matches(/<button\b/), []);
});

test('pass 3 files use no rounded-lg, -xl, -2xl or -3xl', () => {
  assert.deepEqual(pass3Matches(/\brounded-(?:lg|xl|2xl|3xl)\b/), []);
});

test('pass 3 files say «сигнал» and «сохранённый отчёт», not «алерт», «снимок» or «кабинет»', () => {
  assert.deepEqual(pass3Matches(/[Аа]лерт|[Сс]нимк|[Сс]нимок|кабинет/), []);
});

test('pass 3 files confirm with ConfirmDialog, never window.confirm', () => {
  assert.deepEqual(pass3Matches(/\bwindow\.confirm\b|\bconfirm\(/), []);
});

// Pass 4 owns the graph, the PDF documents and the OG image (spec section 8, «Проход 4»).
const graphFiles = ['src/app/graph.css', 'src/components/relation-graph-canvas.ts', 'src/components/GraphMoreMenu.tsx', ...[
  'RelationGraph', 'GraphAddressCommands', 'GraphAnnotations', 'GraphConnectionTable', 'GraphCounterparties', 'GraphDirectExposure',
  'GraphEdgeTransactions', 'GraphExposureChart', 'GraphIndirectExposure', 'GraphMinimap', 'GraphNodeDetails',
  'GraphNodeTabs', 'GraphNodeTransactions', 'GraphPeerLinks', 'GraphSearch', 'GraphTransferFilters', 'GraphWalletMonitor',
  'TransferUsdEstimate', 'AnalyzeTransactionLink',
].map(name => `src/components/${name}.tsx`), ...['graph-network-badge', 'graph-png', 'graph-svg', 'graph-xlsx'].map(name => `src/lib/risk/${name}.ts`)];
const documentFiles = ['src/lib/pdf/ReportDocument.tsx', 'src/lib/pdf/CaseDossierDocument.tsx', 'src/app/[lang]/opengraph-image.tsx'];
const within = (pattern, list) => {
  const missing = list.filter(file => !sources.some(source => source.file === file));
  assert.deepEqual(missing, [], 'listed files exist');
  return matches(pattern).filter(line => list.some(file => line.startsWith(file + ': ')));
};

test('graph, PDF and OG files take every colour from the palette', () => {
  assert.deepEqual(within(/(?<![&\w])#(?:[0-9a-fA-F]{3}){1,2}(?![\w-])/, [...graphFiles, ...documentFiles]), []);
});

test('OG image, PDF documents and graph exports take the brand name from BRAND', () => {
  assert.deepEqual(within(/Wallet Checker/, [...documentFiles, 'src/lib/risk/graph-png.ts', 'src/lib/risk/graph-svg.ts']), []);
});

test('graph files use the ui primitives: no bare <button> and no rounded-lg, -xl, -2xl or -3xl', () => {
  assert.deepEqual(within(/<button\b|\brounded-(?:lg|xl|2xl|3xl)\b/, graphFiles), []);
});

test('an address or a hash is shortened by shortAddr only: one address reads the same on every screen', () => {
  assert.deepEqual(matches(/slice\(0, ?\d+\)[^\n]{0,30}…[^\n]{0,30}slice\(-\d+\)/, ['src/shared/short-addr.ts']), []);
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
