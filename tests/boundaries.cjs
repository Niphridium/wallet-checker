/* Code boundaries (05-app.md §ж «Архитектура кода», ADR-044; CA-3, and C-25 of 00-security.md).
   1. Every import, re-export, import() and require() in src is read with the TypeScript parser; `@/` and relative paths are resolved.
   2. Each file has a layer: by its folder in the new layout (src/shared, src/check, src/core, src/programs/<p>, src/app),
      otherwise by the transition table below. A route handler has the layer its rows name in src/app/routes.manifest.ts.
   3. An import that the table «Разрешённые импорты» forbids fails. Type-only imports count too: they tie the code together all the same.
   4. From the public entry points (the public routes of the list, and the public report: page, layouts, PDF and XLSX), value
      imports stay inside app, check and shared (C-25): never the core, Relay's flows or any program. Type-only imports ship no code.
   5. Between the folders of the new layout only `@/`: a relative import stays inside its own layer folder.
   6. Today's violations are listed in KNOWN. The list only shrinks: a new pair fails, and so does a listed pair that is gone. */
/* eslint-disable @typescript-eslint/no-require-imports */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.join(__dirname, '..');

/** What each layer may import (05-app.md §ж, «Разрешённые импорты»). A program is a folder of src/programs. */
const LAYERS = ['shared', 'check', 'core', 'app'];
function mayImport(from, to) {
  if (from === 'app' || from === to) return true;
  if (to === 'app') return false;
  const below = { shared: [], check: ['shared'], core: ['shared', 'check'] };
  if (Object.hasOwn(below, from)) return below[from].includes(to);
  return to === 'shared' || to === 'check' || to === 'core'; // a program: the core, the public check and the base; never another program
}
const isProgram = layer => !LAYERS.includes(layer);

/**
 * Transition table: where the files of the old layout belong (05-app.md §ж, table «Что туда переедет»). The longest prefix wins.
 * An entry leaves the table in the wave that moves its last file (`git mv`, rule 4 of «Путь переезда»); an entry that matches
 * no file fails the test, and so does an entry that repeats the layer of a shorter one.
 */
const TRANSITION = {
  // shared: the base, no knowledge of cases or programs.
  'src/components/ui/': 'shared',
  'src/lib/ui/': 'shared',
  'src/lib/i18n/': 'shared',
  'src/lib/i18n/report.ts': 'check', // the wording of a risk report: it reads lib/risk, so it moves with the check
  'src/lib/site/': 'shared',
  'src/lib/api/': 'shared',
  'src/lib/auth/': 'shared', // the second factor of ownerRoute (S1)
  'src/lib/storage/': 'shared',
  'src/lib/chains/': 'shared',
  'src/lib/browser/': 'shared',
  'src/lib/zod.ts': 'shared',
  'src/lib/cron-auth.ts': 'shared',
  'src/lib/outbound.ts': 'shared', // the one module of outbound requests
  'src/lib/guides/': 'shared', // articles of the public site
  'src/components/SiteHeader.tsx': 'shared',
  'src/components/SiteFooter.tsx': 'shared',
  'src/components/Disclaimer.tsx': 'shared',
  'src/components/Prose.tsx': 'shared',
  'src/components/LegalSections.tsx': 'shared',
  'src/components/Hint.tsx': 'shared',
  'src/components/SecondFactor.tsx': 'shared', // the authenticator code and its settings: identity, like ownerRoute
  // Pieces of pass 3 outside src/components/ui: primitives of every program's screens, no program data.
  'src/components/MoreMenu.tsx': 'shared', // the «Ещё» menu (rule 13)
  'src/components/ConfirmDialog.tsx': 'shared', // confirmation in <dialog> (rule 14)
  'src/components/OwnerOnly.tsx': 'shared', // hides an owner action from a guest
  'src/components/WorkspacePage.tsx': 'shared', // page tabs of a menu item it is given, and the storage notice
  // check: the public check, its report, PDF, XLSX and the report graph.
  'src/lib/risk/': 'check',
  'src/lib/ofac/': 'check',
  'src/lib/sources/': 'check',
  'src/lib/tron/': 'check',
  'src/lib/bitcoin/': 'check',
  'src/lib/entities/': 'check',
  'src/lib/transactions/': 'check',
  'src/lib/storage/check-snapshots.ts': 'check', // the stored public reports
  'src/lib/pdf/ReportDocument.tsx': 'check',
  'src/components/RelationGraph.tsx': 'check', // TR1 splits it: the report canvas stays in check, the rest goes to the desk
  'src/components/GraphMoreMenu.tsx': 'check', // the «Ещё» menu of the report canvas; only RelationGraph uses it
  'src/components/relation-graph-canvas.ts': 'check',
  'src/components/AddressForm.tsx': 'check',
  'src/components/AnalyzeTransactionLink.tsx': 'check',
  'src/components/EntitySection.tsx': 'check',
  'src/components/Evidence.tsx': 'check',
  'src/components/HeroVisual.tsx': 'check',
  'src/components/PersonalMatches.tsx': 'check',
  'src/components/RecentChecks.tsx': 'check',
  'src/components/ReportActions.tsx': 'check',
  'src/components/ReportInvestigationLinks.tsx': 'check',
  'src/components/ReportOwnerActions.tsx': 'check', // the owner's «Ещё» menu on the public report
  'src/components/RiskScale.tsx': 'check',
  'src/components/SaveReport.tsx': 'check',
  'src/components/TronReportTransfers.tsx': 'check',
  'src/components/TronTransferConflicts.tsx': 'check',
  // core: cases, their versions, dossier and evidence.
  'src/lib/cases/': 'core',
  'src/lib/pdf/CaseDossierDocument.tsx': 'core',
  // graph: check, investigations (desk), radar, reports, lists and labels.
  'src/lib/cases/graph-': 'graph',
  'src/lib/cases/annotations.ts': 'graph',
  'src/lib/cases/connection-': 'graph',
  'src/lib/cases/canvas-search.ts': 'graph',
  'src/lib/cases/load-graph-history.ts': 'graph',
  'src/lib/monitor/': 'graph',
  'src/lib/reports/': 'graph',
  'src/lib/analysis/': 'graph',
  'src/lib/batch/': 'graph',
  'src/lib/lists/': 'graph',
  'src/components/Graph': 'graph',
  'src/components/WalletRadar.tsx': 'graph',
  'src/components/Monitor': 'graph',
  'src/components/AlertStatusHistory.tsx': 'graph',
  'src/components/Account.tsx': 'graph',
  'src/components/AddressEntities.tsx': 'graph',
  'src/components/AddressHistory.tsx': 'graph',
  'src/components/AnalysisHistory.tsx': 'graph',
  'src/components/BatchChecks.tsx': 'graph',
  'src/components/BitcoinOutputReview.tsx': 'graph',
  'src/components/EntityLabelReview.tsx': 'graph',
  'src/components/FundSources.tsx': 'graph',
  'src/components/NamedLists.tsx': 'graph',
  'src/components/NewAnalysisForm.tsx': 'graph',
  'src/components/PersonalLists.tsx': 'graph',
  'src/components/PersonalListsPanel.tsx': 'graph',
  'src/components/SavedRiskReports.tsx': 'graph',
  'src/components/SourceAnalysis.tsx': 'graph',
  'src/components/TransactionAnalysisForm.tsx': 'graph',
  'src/components/TransferUsdEstimate.tsx': 'graph',
  'src/components/WalletBlockAction.tsx': 'graph',
  // relay: cases on screen, the assistant.
  'src/lib/cases/assistant': 'relay',
  'src/components/Case': 'relay',
  'src/components/AssistantWorkspace.tsx': 'relay',
  'src/components/TransferDecisionForm.tsx': 'relay',
  // app: the frame of the workspace, where the programs stand side by side.
  'src/components/WorkspaceShell.tsx': 'app',
  'src/components/WorkspaceAlerts.tsx': 'app',
  'src/components/WorkspaceSearch.tsx': 'app',
};

/** Files of src/app with another layer than app. The route list is data that the shared ownerRoute reads; it imports nothing. */
const PLACED = { 'src/app/routes.manifest.ts': 'shared' };

/**
 * The public report: its page, the layouts around it, and its PDF and XLSX handlers (05-app.md §ж, rule 2; C-25). With the public
 * routes of the list they are the public entry points. Each line must name a file that exists, so a move cannot empty the check.
 */
const PUBLIC_FILES = [
  ['src/app/[lang]/(report)/report/[id]/page.tsx'],
  ['src/app/[lang]/(report)/layout.tsx'],
  ['src/app/[lang]/(report)/report/[id]/pdf/route.ts'],
  ['src/app/[lang]/(report)/report/[id]/xlsx/route.ts'],
  ['src/app/[lang]/layout.tsx'],
];

/**
 * Known violations of today's code, `importer -> imported` (05-app.md §ж, «Автоматическая проверка», item 5). Only shrinks.
 * The imports from RelationGraph.tsx, relation-graph-canvas.ts, ReportOwnerActions.tsx, lib/pdf/ReportDocument.tsx,
 * lib/risk/graph-xlsx.ts and lib/risk/graph-counterparties.ts also lie on the import paths of the public report, its PDF and XLSX:
 * C-25 does not hold for them yet. TR1 splits the report canvas from the desk.
 */
const KNOWN = [
  // shared may not import check (3): the base reads the risk types of the public check.
  'src/lib/chains/address.ts -> src/lib/risk/types.ts',
  'src/lib/i18n/index.ts -> src/lib/risk/types.ts',
  'src/lib/storage/server.ts -> src/lib/risk/types.ts',
  // check may not import core (21): the public check reaches case code (deep-check jobs, transfer estimates, reviews).
  'src/components/RelationGraph.tsx -> src/lib/cases/model.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/paths.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/transfer-estimate.ts',
  'src/components/ReportInvestigationLinks.tsx -> src/lib/cases/report-source.ts',
  'src/components/ReportOwnerActions.tsx -> src/lib/cases/report-source.ts',
  'src/components/relation-graph-canvas.ts -> src/lib/cases/model.ts',
  'src/lib/bitcoin/client.ts -> src/lib/cases/deep-check-jobs.ts',
  'src/lib/risk/bitcoin-engine.ts -> src/lib/cases/deep-check-jobs.ts',
  'src/lib/risk/check-quality.ts -> src/lib/cases/receipt-review.ts',
  'src/lib/risk/engine.ts -> src/lib/cases/deep-check-jobs.ts',
  'src/lib/risk/graph-counterparties.ts -> src/lib/cases/transfer-estimate.ts',
  'src/lib/risk/graph-transactions-csv.ts -> src/lib/cases/transfer-estimate.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/conclusion.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/evidence.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/model.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/paths.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/transfer-estimate.ts',
  'src/lib/risk/types.ts -> src/lib/cases/deep-check-jobs.ts',
  'src/lib/tron/client.ts -> src/lib/cases/deep-check-jobs.ts',
  'src/lib/tron/receipt-proof.d.cts -> src/lib/cases/deep-check-jobs.ts',
  // check may not import graph (39): the report canvas and the report exports reach the investigation desk; TR1 splits RelationGraph.
  'src/components/PersonalMatches.tsx -> src/lib/lists/server.ts',
  'src/components/RelationGraph.tsx -> src/components/GraphAddressCommands.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphAnnotations.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphConnectionTable.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphCounterparties.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphDirectExposure.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphEdgeTransactions.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphIndirectExposure.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphMinimap.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphMonitorAlerts.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphNodeDetails.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphNodeTabs.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphNodeTransactions.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphPeerLinks.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphSearch.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphTransferFilters.tsx',
  'src/components/RelationGraph.tsx -> src/components/GraphWalletMonitor.tsx',
  'src/components/RelationGraph.tsx -> src/components/WalletBlockAction.tsx',
  'src/components/RelationGraph.tsx -> src/lib/cases/annotations.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/canvas-search.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/connection-colors.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/connection-groups.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/graph-label-spacing.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/graph-library.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/graph-path.ts',
  'src/components/RelationGraph.tsx -> src/lib/cases/graph-view.ts',
  'src/components/ReportOwnerActions.tsx -> src/components/WalletBlockAction.tsx',
  'src/components/relation-graph-canvas.ts -> src/lib/cases/annotations.ts',
  'src/components/relation-graph-canvas.ts -> src/lib/cases/graph-view.ts',
  'src/lib/entities/reviews.ts -> src/lib/lists/model.ts',
  'src/lib/pdf/ReportDocument.tsx -> src/lib/cases/annotations.ts',
  'src/lib/pdf/ReportDocument.tsx -> src/lib/cases/connection-colors.ts',
  'src/lib/risk/graph-counterparties-csv.ts -> src/lib/lists/csv-export.ts',
  'src/lib/risk/graph-counterparties.ts -> src/lib/cases/annotations.ts',
  'src/lib/risk/graph-transactions-csv.ts -> src/lib/cases/annotations.ts',
  'src/lib/risk/graph-transactions-csv.ts -> src/lib/lists/csv-export.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/annotations.ts',
  'src/lib/risk/graph-xlsx.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/risk/types.ts -> src/lib/lists/server.ts',
  // core may not import graph (29): case code knows the graph canvas; C1, C2 and G1 move it.
  'src/app/api/cases/route.ts -> src/lib/cases/graph-import.ts',
  'src/lib/cases/browser-draft.ts -> src/lib/cases/annotations.ts',
  'src/lib/cases/browser-draft.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/browser-draft.ts -> src/lib/cases/graph-route-input.ts',
  'src/lib/cases/browser-draft.ts -> src/lib/cases/graph-view.ts',
  'src/lib/cases/dossier.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/dossier.ts -> src/lib/cases/graph-layout.ts',
  'src/lib/cases/dossier.ts -> src/lib/lists/csv-export.ts',
  'src/lib/cases/merge-draft.ts -> src/lib/cases/annotations.ts',
  'src/lib/cases/merge-draft.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/merge-draft.ts -> src/lib/cases/graph-route-input.ts',
  'src/lib/cases/merge-draft.ts -> src/lib/cases/graph-route.ts',
  'src/lib/cases/merge-draft.ts -> src/lib/cases/graph-view.ts',
  'src/lib/cases/model.ts -> src/lib/cases/annotations.ts',
  'src/lib/cases/model.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/model.ts -> src/lib/cases/graph-view.ts',
  'src/lib/cases/server.ts -> src/lib/cases/annotations.ts',
  'src/lib/cases/server.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-import.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-layout.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-library.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-route-input.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-route.ts',
  'src/lib/cases/server.ts -> src/lib/cases/graph-view.ts',
  'src/lib/cases/server.ts -> src/lib/reports/server.ts',
  'src/lib/cases/transfer-estimate.ts -> src/lib/cases/annotations.ts',
  'src/lib/cases/version-changes.ts -> src/lib/cases/connection-colors.ts',
  'src/lib/cases/version-changes.ts -> src/lib/cases/graph-library.ts',
  'src/lib/cases/workspace-text.ts -> src/lib/cases/graph-import.ts',
  // graph may not import relay (2): Граф links into Relay screens.
  'src/components/MonitorAlerts.tsx -> src/lib/cases/assistant-location.ts',
  // relay may not import graph (17): the case screens draw the graph canvas; rule 1: programs meet only in src/app.
  'src/components/CaseDraftComparison.tsx -> src/lib/cases/graph-view.ts',
  'src/components/CaseList.tsx -> src/components/GraphLibraryOverview.tsx',
  'src/components/CaseList.tsx -> src/components/GraphLibraryThumbnail.tsx',
  'src/components/CaseList.tsx -> src/lib/cases/graph-library.ts',
  'src/components/CasesPage.tsx -> src/lib/cases/graph-import.ts',
  'src/components/CasesPage.tsx -> src/lib/cases/graph-library.ts',
  'src/components/CasesWorkspace.tsx -> src/components/AddressEntities.tsx',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/annotations.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/canvas-search.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-history.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-import.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-layout.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-library.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-route-input.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-route.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/graph-view.ts',
  'src/components/CasesWorkspace.tsx -> src/lib/cases/load-graph-history.ts',
];

// ---------------------------------------------------------------------------------------------------------------------

const CODE = /\.(?:tsx?|jsx?|[cm][jt]s)$/;
let files;
/** Source files of src: path relative to the repository → text. `overrides` adds or replaces files (probes). */
function sources(overrides = {}) {
  if (!files) {
    files = {};
    (function walk(dir) {
      for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
        const file = path.posix.join(dir, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (CODE.test(entry.name)) files[file] = fs.readFileSync(path.join(root, file), 'utf8');
      }
    })('src');
  }
  return { ...files, ...overrides };
}

const parsed = new Map();
/** The imports of one file: specifier and whether it is type-only, plus problems the test cannot read past. */
function importsOf(file, text) {
  if (parsed.get(file)?.text === text) return parsed.get(file).result;
  const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : /\.[cm]?js$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = [], problems = [];
  const literal = node => node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
  const allTypes = elements => elements.length > 0 && elements.every(element => element.isTypeOnly);
  (function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = !!clause && (clause.isTypeOnly
        || (!clause.name && !!clause.namedBindings && ts.isNamedImports(clause.namedBindings) && allTypes(clause.namedBindings.elements)));
      found.push({ spec: literal(node.moduleSpecifier), typeOnly });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const typeOnly = node.isTypeOnly || (!!node.exportClause && ts.isNamedExports(node.exportClause) && allTypes(node.exportClause.elements));
      found.push({ spec: literal(node.moduleSpecifier), typeOnly });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      found.push({ spec: literal(node.moduleReference.expression), typeOnly: node.isTypeOnly });
    } else if (ts.isImportTypeNode(node)) {
      const spec = ts.isLiteralTypeNode(node.argument) ? literal(node.argument.literal) : undefined;
      if (spec === undefined) problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} computes the module name; write it as a string`);
      else found.push({ spec, typeOnly: true });
    } else if (ts.isCallExpression(node)
      && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const spec = literal(node.arguments[0]);
      if (spec === undefined) problems.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1} computes the module name; write it as a string`);
      else found.push({ spec, typeOnly: false });
    }
    ts.forEachChild(node, visit);
  })(tree);
  const result = { found, problems };
  parsed.set(file, { text, result });
  return result;
}

/** The file a specifier names, or null for a package or a file that is not code; undefined when a local specifier names nothing. */
function resolve(files, from, spec) {
  if (!spec.startsWith('@/') && !spec.startsWith('.')) return null;
  const base = spec.startsWith('@/') ? 'src/' + spec.slice(2) : path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'];
  for (const candidate of [base, ...extensions.map(ext => base + ext), ...extensions.map(ext => `${base}/index${ext}`)]) {
    if (Object.hasOwn(files, candidate)) return candidate;
  }
  return fs.existsSync(path.join(root, base)) && fs.statSync(path.join(root, base)).isFile() && !CODE.test(base) ? null : undefined;
}

/** The route list as data. It may import nothing, so `require` refuses. */
function manifest(text) {
  const { outputText } = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const fixture = { exports: {} };
  new Function('require', 'module', 'exports', outputText)(name => { throw new Error('src/app/routes.manifest.ts imports ' + name); }, fixture, fixture.exports);
  return fixture.exports.ROUTES;
}

/** Route files: the URL path Next serves (route groups dropped) and the layer of its rows in the route list. */
function routeLayers(files) {
  const ROUTES = manifest(files['src/app/routes.manifest.ts']);
  const layers = {}, problems = [];
  for (const file of Object.keys(files).filter(name => /^src\/app\/(?:.*\/)?route\.[cm]?[jt]sx?$/.test(name))) {
    const url = '/' + file.slice('src/app/'.length).split('/').slice(0, -1).filter(part => !/^\(.*\)$/.test(part)).join('/');
    const rows = ROUTES.filter(row => row.path === url);
    const set = new Set(rows.map(row => row.layer));
    const open = rows.some(row => row.access === 'public');
    if (set.size !== 1) problems.push(`${file}: the rows of ${url} in src/app/routes.manifest.ts must name one layer, found ${[...set].join(', ') || 'none'}`);
    else if (open && !set.has('check')) problems.push(`${file}: ${url} is public, so it runs check code (C-25); its rows name ${[...set][0]}`);
    else layers[file] = { layer: [...set][0], open, url };
  }
  return { layers, problems };
}

/** The folder of the new layout a file lives in (`src/core/`, `src/programs/graph/`…), if any. */
const home = file => file.match(/^src\/(?:shared|check|core|programs\/[^/]+)\//)?.[0];

/** Layer of a file, or undefined when nothing places it. */
function layerOf(file, routes) {
  if (routes[file]) return routes[file].layer;
  const folder = home(file);
  if (folder) return folder.split('/').at(-2);
  if (Object.hasOwn(PLACED, file)) return PLACED[file];
  if (file.startsWith('src/app/') || file === 'src/proxy.ts') return 'app';
  let best;
  for (const prefix of Object.keys(TRANSITION)) if (file.startsWith(prefix) && prefix.length > (best?.length ?? 0)) best = prefix;
  return best && TRANSITION[best];
}

/** All violations for a set of source files: `importer -> imported` pairs with their reason, and problems that are not pairs. */
function analyse(files, publicFiles = PUBLIC_FILES) {
  const problems = [];
  const { layers: routes, problems: routeProblems } = routeLayers(files);
  problems.push(...routeProblems);
  const layer = {}, edges = {};
  for (const [file, text] of Object.entries(files)) {
    layer[file] = layerOf(file, routes);
    if (!layer[file]) problems.push(`${file} has no layer: put new code in src/{shared,check,core,programs/<p>} (05-app.md §ж)`);
    const { found, problems: unreadable } = importsOf(file, text);
    problems.push(...unreadable);
    edges[file] = [];
    for (const { spec, typeOnly } of found) {
      if (spec === undefined) continue;
      const target = resolve(files, file, spec);
      if (target === undefined) problems.push(`${file}: cannot resolve ${spec}`);
      else if (target) {
        edges[file].push({ target, typeOnly });
        if (spec.startsWith('.') && (home(file) || home(target)) && home(file) !== home(target)) {
          problems.push(`${file}: import ${target} through @/; a relative import stays inside its layer folder (05-app.md §ж, rule 3)`);
        }
      }
    }
  }
  const pairs = new Map();
  const add = (from, to, why) => {
    const key = `${from} -> ${to}`;
    if (!pairs.get(key)?.includes(why)) pairs.set(key, pairs.has(key) ? `${pairs.get(key)}; ${why}` : why);
  };
  for (const [file, list] of Object.entries(edges)) {
    for (const { target } of list) {
      if (layer[file] && layer[target] && !mayImport(layer[file], layer[target])) add(file, target, `${layer[file]} may not import ${layer[target]}`);
    }
  }
  // Public entry points: the routes without sign-in and the public report. Their value imports stay in app, check and shared.
  const listed = publicFiles.flatMap(paths => {
    const file = paths.find(candidate => Object.hasOwn(files, candidate));
    if (!file) problems.push(`the public entry ${paths.join(' or ')} does not exist: name its new path in PUBLIC_FILES`);
    else if (/\/route\.[cm]?[jt]sx?$/.test(file) && !routes[file]?.open) problems.push(`${file} is in PUBLIC_FILES, but the route list does not mark it public`);
    return file ? [file] : [];
  });
  const entries = [...new Set([...Object.keys(routes).filter(file => routes[file].open), ...listed])];
  const seen = new Set(entries), queue = [...entries];
  while (queue.length) {
    const file = queue.shift();
    for (const { target, typeOnly } of edges[file]) {
      if (typeOnly) continue;
      if (layer[target] === 'core' || isProgram(layer[target] ?? 'app')) add(file, target, `public entry point reaches ${layer[target]}`);
      else if (!seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return { pairs, problems, layer, entries, edges };
}

/** Pairs that are not in the list, and listed pairs that no longer exist. */
function compare(pairs, known) {
  return { added: [...pairs.keys()].filter(pair => !known.includes(pair)).sort(), gone: known.filter(pair => !pairs.has(pair)) };
}
const lines = (pairs, list) => list.map(pair => `  '${pair}',${pairs.has(pair) ? ' // ' + pairs.get(pair) : ''}`).join('\n');

const today = analyse(sources());
const probe = overrides => analyse(sources(overrides));
const text = file => sources()[file];

test('every file of src has a layer, every import resolves, every route path names one layer', () => {
  assert.deepEqual(today.problems, []);
  assert.ok(Object.keys(today.layer).length > 300, String(Object.keys(today.layer).length));
});

test('the public entry points: the public routes of the list, and the public report with its layouts (C-25)', () => {
  const resolved = PUBLIC_FILES.map(paths => paths.find(file => Object.hasOwn(sources(), file)));
  const routes = today.entries.filter(file => /\/route\.ts$/.test(file));
  assert.deepEqual(routes.map(file => file.replace(/\/\([^/]+\)/g, '')).sort(), [
    'src/app/[lang]/report/[id]/pdf/route.ts', 'src/app/[lang]/report/[id]/xlsx/route.ts', 'src/app/api/check/route.ts',
    'src/app/api/graph/[id]/neighbors/route.ts', 'src/app/api/graph/peer-links/route.ts', 'src/app/api/transaction-analysis/route.ts',
    'src/app/verify-case.html/route.ts',
  ]);
  for (const file of resolved) assert.ok(today.entries.includes(file), file);
  assert.equal(today.entries.length, 10);
});

test('probe: a public entry that no longer exists, or a listed route the list does not mark public, fails', () => {
  const moved = analyse(sources(), [['src/app/[lang]/(gone)/report/[id]/page.tsx'], ...PUBLIC_FILES.slice(1)]);
  assert.deepEqual(moved.problems, ['the public entry src/app/[lang]/(gone)/report/[id]/page.tsx does not exist: name its new path in PUBLIC_FILES']);
  const files = sources();
  for (const file of PUBLIC_FILES[0]) delete files[file];
  assert.ok(analyse(files).problems.includes(`the public entry ${PUBLIC_FILES[0].join(' or ')} does not exist: name its new path in PUBLIC_FILES`));
  const signed = analyse(sources(), [...PUBLIC_FILES, ['src/app/api/cases/route.ts']]);
  assert.deepEqual(signed.problems, ['src/app/api/cases/route.ts is in PUBLIC_FILES, but the route list does not mark it public']);
});

/** Files a file reaches through value imports (type-only imports ship no code). */
function reach(analysis, from) {
  const seen = new Set(from), queue = [...from];
  while (queue.length) {
    for (const { target, typeOnly } of analysis.edges[queue.shift()] ?? []) {
      if (!typeOnly && !seen.has(target)) { seen.add(target); queue.push(target); }
    }
  }
  return seen;
}

test('core test 12: the code of src/core never reaches the module of outbound requests (C-29)', () => {
  const core = Object.keys(sources()).filter(file => file.startsWith('src/core/'));
  assert.ok(core.length >= 7, String(core.length));
  assert.equal(reach(today, core).has('src/lib/outbound.ts'), false);
  // Probe: one import of a network client from the core is found.
  const leaked = probe({ 'src/core/codes.ts': `import { getAccount } from "@/lib/tron/client";\n${text('src/core/codes.ts')}` });
  assert.equal(reach(leaked, core).has('src/lib/outbound.ts'), true);
});

/** The tables, functions and routes of the decision engine (D1a): what a run writes and how it is read. */
const ENGINE = /\bflow_(?:defs|versions|runs|list|read|version|create|save_draft|request_release|decide|take_offline|archive|log_export|commit_segment|run_read|run_list|report|list_contains|subject_history|named_entries)\b|\/api\/(?:flows|runs)\b|@\/programs\/relay\//;

test('engine 21: everything the public check and the public report run, known violations included, names no table, function or route of the decision engine, so a live scheme cannot change a byte of them (C-25)', () => {
  const closure = [...reach(today, today.entries)];
  assert.ok(closure.length > 100, String(closure.length));
  assert.ok(closure.some(file => file.startsWith('src/lib/cases/')), 'the closure goes through the known violations into the core');
  // The list of routes names every path, the engine's too, and reads nothing.
  assert.deepEqual(closure.filter(file => file !== 'src/app/routes.manifest.ts' && ENGINE.test(text(file))).sort(), []);
  // Probe: one value import of the engine's store from a file of the closure is found, even behind a known violation.
  const leaked = probe({ 'src/lib/cases/model.ts': `import { runList } from "@/programs/relay/flows/store";\nvoid runList;\n${text('src/lib/cases/model.ts')}` });
  assert.ok(reach(leaked, leaked.entries).has('src/programs/relay/flows/store.ts'));
});

test('no new violation, and every known one is still there: the list only shrinks', () => {
  const { added, gone } = compare(today.pairs, KNOWN);
  assert.deepEqual(added, [], `New imports across a boundary. Import through a layer the table allows, or move the code (05-app.md §ж):\n${lines(today.pairs, added)}`);
  assert.deepEqual(gone, [], `These violations are fixed: delete their lines from KNOWN:\n${lines(today.pairs, gone)}`);
  assert.equal(new Set(KNOWN).size, KNOWN.length, 'KNOWN repeats a line');
});

test('every entry of the transition table places a file and changes the layer of the entry it refines', () => {
  const all = Object.keys(sources());
  for (const [prefix, layer] of Object.entries(TRANSITION)) {
    assert.ok(all.some(file => file.startsWith(prefix)), `${prefix} places no file: delete the entry`);
    const parent = Object.keys(TRANSITION).filter(other => other !== prefix && prefix.startsWith(other)).sort((a, b) => b.length - a.length)[0];
    if (parent) assert.notEqual(layer, TRANSITION[parent], `${prefix} repeats the layer of ${parent}: delete the entry`);
    assert.ok(['shared', 'check', 'core', 'graph', 'relay', 'app'].includes(layer), prefix);
  }
});

test('probe: a program that imports another program fails, also by type, re-export or import()', () => {
  for (const line of ['import { relayNav } from "@/programs/relay/nav";\nexport const nav = relayNav;', 'import type { relayNav } from "@/programs/relay/nav";\nexport type Nav = typeof relayNav;',
    'export * from "@/programs/relay/nav";', 'export const later = () => import("@/programs/relay/nav");', 'export type Later = typeof import("@/programs/relay/nav");']) {
    const result = probe({ 'src/programs/graph/probe.ts': line });
    assert.equal(result.pairs.get('src/programs/graph/probe.ts -> src/programs/relay/nav.ts'), 'graph may not import relay', line);
    assert.deepEqual(compare(result.pairs, KNOWN).added, ['src/programs/graph/probe.ts -> src/programs/relay/nav.ts'], line);
  }
});

test('probe: the public check that imports the core or a program fails, in the new layout and through the transition table', () => {
  const core = { 'src/core/probe.ts': 'export const probe = 1;\n' };
  assert.equal(probe({ ...core, 'src/check/probe.ts': 'import { probe } from "@/core/probe";\nexport const value = probe;' })
    .pairs.get('src/check/probe.ts -> src/core/probe.ts'), 'check may not import core');
  const old = probe({ 'src/lib/risk/probe.ts': 'import { caseLink } from "@/lib/cases/model";\nimport { graphNav } from "@/programs/graph/nav";\nexport const value = [caseLink, graphNav];' });
  assert.equal(old.pairs.get('src/lib/risk/probe.ts -> src/lib/cases/model.ts'), 'check may not import core');
  assert.equal(old.pairs.get('src/lib/risk/probe.ts -> src/programs/graph/nav.ts'), 'check may not import graph');
});

test('probe: the base imports nothing above it, the core no program, and only the page layer imports src/app', () => {
  const result = probe({
    'src/shared/probe.ts': 'import type { RiskReport } from "@/lib/risk/types";\nexport type Report = RiskReport;',
    'src/core/probe.ts': 'import { relayNav } from "@/programs/relay/nav";\nexport const nav = relayNav;',
    'src/programs/graph/probe.ts': 'import { WORKSPACE_NAV } from "@/app/[lang]/(workspace)/nav";\nexport const nav = WORKSPACE_NAV;',
  });
  assert.equal(result.pairs.get('src/shared/probe.ts -> src/lib/risk/types.ts'), 'shared may not import check');
  assert.equal(result.pairs.get('src/core/probe.ts -> src/programs/relay/nav.ts'), 'core may not import relay');
  assert.equal(result.pairs.get('src/programs/graph/probe.ts -> src/app/[lang]/(workspace)/nav.ts'), 'graph may not import app');
});

test('probe: a public entry point that reaches the core or a program fails, also through the page layer; types pass', () => {
  const page = PUBLIC_FILES[0].find(file => Object.hasOwn(sources(), file));
  const panel = page.replace(/page\.tsx$/, 'probe-panel.tsx');
  const result = probe({
    [page]: text(page) + '\nimport "@/lib/cases/server";\nimport "./probe-panel";\nimport type { CaseListItem } from "@/lib/cases/model";\nexport type Probe = CaseListItem;\n',
    [panel]: 'import { relayNav } from "@/programs/relay/nav";\nexport const nav = relayNav;\n',
    'src/app/api/check/route.ts': text('src/app/api/check/route.ts') + '\nimport "@/programs/graph/nav";\n',
  });
  assert.equal(result.pairs.get(`${page} -> src/lib/cases/server.ts`), 'public entry point reaches core');
  assert.equal(result.pairs.get(`${panel} -> src/programs/relay/nav.ts`), 'public entry point reaches relay');
  assert.equal(result.pairs.get(`${page} -> src/lib/cases/model.ts`), undefined);
  assert.ok(result.pairs.has('src/app/api/check/route.ts -> src/programs/graph/nav.ts'));
  assert.deepEqual(compare(result.pairs, KNOWN).added, [`${page} -> src/lib/cases/server.ts`, `${panel} -> src/programs/relay/nav.ts`,
    'src/app/api/check/route.ts -> src/programs/graph/nav.ts']);
});

test('probe: a route handler imports only its own layer and what it may import', () => {
  const route = 'src/app/api/graphs/route.ts';
  assert.equal(probe({ [route]: text(route) + '\nimport "@/lib/cases/assistant";\n' }).pairs.get(`${route} -> src/lib/cases/assistant.ts`), 'graph may not import relay');
  const manifest = text('src/app/routes.manifest.ts');
  const split = manifest.replace('{ path: "/api/monitoring", layer: "graph", method: "GET"', '{ path: "/api/monitoring", layer: "relay", method: "GET"');
  assert.notEqual(split, manifest);
  assert.deepEqual(probe({ 'src/app/routes.manifest.ts': split }).problems,
    ['src/app/api/monitoring/route.ts: the rows of /api/monitoring in src/app/routes.manifest.ts must name one layer, found relay, graph']);
  const core = manifest.replace('{ path: "/api/check", layer: "check"', '{ path: "/api/check", layer: "core"');
  assert.deepEqual(probe({ 'src/app/routes.manifest.ts': core }).problems, ['src/app/api/check/route.ts: /api/check is public, so it runs check code (C-25); its rows name core']);
  assert.ok(probe({ 'src/app/api/probe/route.ts': 'export async function GET() { return new Response(); }\n' }).problems
    .includes('src/app/api/probe/route.ts: the rows of /api/probe in src/app/routes.manifest.ts must name one layer, found none'));
  assert.throws(() => probe({ 'src/app/routes.manifest.ts': 'import "@/lib/cases/server";\n' + manifest }), /routes\.manifest\.ts imports @\/lib\/cases\/server/);
});

test('probe: a computed module name, an unplaced file, an unresolved import and a relative path between layer folders fail', () => {
  const result = probe({
    'src/programs/graph/probe.ts': 'const name = "@/programs/relay/nav";\nexport const later = () => import(name);\nexport const now = () => require(`${name}`);\n',
    'src/lib/probe.ts': 'export const probe = 1;\n',
    'src/programs/relay/probe.ts': 'import { graphNav } from "@/programs/graph/missing";\nexport const nav = graphNav;\n',
    'src/core/probe.ts': 'export const probe = 1;\n',
    'src/programs/graph/probe-relative.ts': 'import { probe } from "../../core/probe";\nimport { graphNav } from "./nav";\nexport const value = [probe, graphNav];\n',
  });
  assert.deepEqual(result.problems.sort(), [
    'src/lib/probe.ts has no layer: put new code in src/{shared,check,core,programs/<p>} (05-app.md §ж)',
    'src/programs/graph/probe-relative.ts: import src/core/probe.ts through @/; a relative import stays inside its layer folder (05-app.md §ж, rule 3)',
    'src/programs/graph/probe.ts:2 computes the module name; write it as a string',
    'src/programs/graph/probe.ts:3 computes the module name; write it as a string',
    'src/programs/relay/probe.ts: cannot resolve @/programs/graph/missing',
  ]);
});

test('probe: a fixed violation must leave KNOWN, and a new one must not hide behind it', () => {
  const file = 'src/components/MonitorAlerts.tsx';
  const fixed = text(file).replace('import { caseVersionPath } from "@/lib/cases/assistant-location";\n',
    'const caseVersionPath = (id: string, version: number) => `/cases/${id}?version=${version}`;\n');
  assert.notEqual(fixed, text(file));
  const result = probe({ [file]: fixed, 'src/programs/relay/probe.ts': 'import { graphNav } from "@/programs/graph/nav";\nexport const nav = graphNav;\n' });
  assert.deepEqual(compare(result.pairs, KNOWN), {
    added: ['src/programs/relay/probe.ts -> src/programs/graph/nav.ts'],
    gone: ['src/components/MonitorAlerts.tsx -> src/lib/cases/assistant-location.ts'],
  });
});
