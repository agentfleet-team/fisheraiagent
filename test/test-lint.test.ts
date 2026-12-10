import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

// Test lint (agentfleet-team/fisheraiagent#298, owner rule 56): a test never
// passes because its assertion was skipped. An assertion call that sits in a
// branch (if, ?:, &&, ||, ??, case, catch) or after an early return can be
// skipped, and the test then passes without checking anything. Three review
// rounds refused this by hand (#258 r1 item 2, #275 r1 R1, #286 r1 R1); this
// test refuses it by AST. A checked-in baseline lists the hits that exist at
// the time of writing (burn-down: #299). A hit outside the baseline fails.
// A baseline entry with no hit fails too, so the baseline only shrinks.

const TEST_DIR = import.meta.dirname;
const FIXTURES = join(TEST_DIR, 'fixtures', 'scan');
const BASELINE_FILE = join(FIXTURES, 'conditional-assert-baseline.json');

export type HitKind = 'if' | 'ternary' | 'logical' | 'case' | 'catch' | 'after-return' | 'import' | 'opt-out-reason' | 'arg-guard';

export interface Hit {
  file: string;
  line: number;
  kind: HitKind;
  text: string;
}

export interface OptOut {
  file: string;
  line: number;
  reason: string;
}

export interface ScanResult {
  hits: Hit[];
  optOuts: OptOut[];
}

interface BaselineEntry {
  file: string;
  text: string;
  kind: HitKind;
}

const MIN_REASON = 10;
const ASSERT_MODULES = new Set(['assert', 'node:assert', 'assert/strict', 'node:assert/strict']);
const TEST_FUNCTIONS = new Set(['test', 'it', 'describe', 'suite', 'before', 'after', 'beforeEach', 'afterEach']);
const OPT_OUT = /^\/\/\s*lint-allow conditional-assert\b:?(.*)$/;
const HELPER_NAME = /^assert[A-Z]\w*$/;
const GUARD_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

// Names along a callee such as `t.assert.ok`, root first. Empty when the
// callee is not a plain identifier or property chain.
function calleeChain(expr: ts.Expression): string[] {
  if (ts.isIdentifier(expr)) return [expr.text];
  if (ts.isPropertyAccessExpression(expr)) {
    const head = calleeChain(expr.expression);
    return head.length === 0 ? [] : [...head, expr.name.text];
  }
  return [];
}

function isAssertionCall(call: ts.CallExpression): boolean {
  const chain = calleeChain(call.expression);
  if (chain.length === 0) return false;
  const last = chain[chain.length - 1];
  const viaAssert = chain[0] === 'assert' || chain[1] === 'assert';
  if (viaAssert && last === 'fail') return false;
  return viaAssert || HELPER_NAME.test(last);
}

function isTestFunctionCall(call: ts.CallExpression): boolean {
  const chain = calleeChain(call.expression);
  return chain.length > 0 && (TEST_FUNCTIONS.has(chain[0]) || TEST_FUNCTIONS.has(chain[chain.length - 1]));
}

function skipParens(node: ts.Node): ts.Node {
  let n = node;
  while (n.parent && (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isNonNullExpression(n.parent))) n = n.parent;
  return n;
}

type Boundary = 'inline' | 'stop';

// A function ends the walk when it is a test callback or a named helper.
// An inline callback (an argument of a call) is walked through.
function functionBoundary(fn: ts.FunctionLikeDeclaration): Boundary {
  const outer = skipParens(fn);
  const parent = outer.parent;
  if (parent && (ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.arguments?.includes(outer as ts.Expression)) {
    return ts.isCallExpression(parent) && isTestFunctionCall(parent) ? 'stop' : 'inline';
  }
  return 'stop';
}

function holdsReturn(node: ts.Node): boolean {
  if (ts.isReturnStatement(node)) return true;
  if (ts.isFunctionLike(node)) return false;
  return ts.forEachChild(node, (c) => (holdsReturn(c) ? true : undefined)) === true;
}

function statementsOf(node: ts.Node): readonly ts.Statement[] | undefined {
  if (ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node)) return node.statements;
  return undefined;
}

// Why the call can be skipped, as seen from one edge of its ancestor chain.
function skipReason(parent: ts.Node, child: ts.Node): HitKind | undefined {
  if (ts.isIfStatement(parent) && (child === parent.thenStatement || child === parent.elseStatement)) return 'if';
  if (ts.isConditionalExpression(parent) && (child === parent.whenTrue || child === parent.whenFalse)) return 'ternary';
  if (ts.isBinaryExpression(parent) && GUARD_OPERATORS.has(parent.operatorToken.kind) && child === parent.right) return 'logical';
  if ((ts.isCaseClause(parent) || ts.isDefaultClause(parent)) && child !== (parent as ts.CaseClause).expression) return 'case';
  if (ts.isCatchClause(parent) && child === parent.block) return 'catch';
  const statements = statementsOf(parent);
  if (statements) {
    const at = statements.indexOf(child as ts.Statement);
    if (at > 0 && statements.slice(0, at).some(holdsReturn)) return 'after-return';
  }
  return undefined;
}

function whySkippable(call: ts.CallExpression): HitKind | undefined {
  let child: ts.Node = call;
  for (let parent = call.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isFunctionLike(parent) && functionBoundary(parent as ts.FunctionLikeDeclaration) === 'stop') return undefined;
    const reason = skipReason(parent, child);
    if (reason) return reason;
  }
  return undefined;
}

// A guard inside an assert argument (#303): the assert checks nothing on the
// branch the guard skips, and no skip reason above sees it. The shapes are
// narrow on purpose (#303 F3): a blanket OR-in-argument hit gives 16 false
// positives on alternative wordings such as `a.includes(x) || a.includes(y)`.
function isLiteralBool(node: ts.Node): boolean {
  return node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword;
}

function isUnguardedLeft(left: ts.Expression): boolean {
  if (ts.isPrefixUnaryExpression(left)) return left.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isBinaryExpression(left)) {
    const op = left.operatorToken.kind;
    const notEqual = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
    return notEqual && (ts.isStringLiteral(left.right) || ts.isNumericLiteral(left.right));
  }
  return false;
}

function isArgumentGuard(node: ts.Node): boolean {
  if (ts.isConditionalExpression(node)) return isLiteralBool(node.whenTrue) || isLiteralBool(node.whenFalse);
  if (!ts.isBinaryExpression(node)) return false;
  const op = node.operatorToken.kind;
  if (op === ts.SyntaxKind.QuestionQuestionToken) return node.right.kind === ts.SyntaxKind.TrueKeyword;
  return op === ts.SyntaxKind.BarBarToken && isUnguardedLeft(node.left);
}

// The first guard node in the arguments, in source order. A function is not
// entered: its body runs on its own call, and the assert does not depend on it.
function argumentGuard(call: ts.CallExpression): ts.Node | undefined {
  const find = (node: ts.Node): ts.Node | undefined => {
    if (ts.isFunctionLike(node)) return undefined;
    if (isArgumentGuard(node)) return node;
    return ts.forEachChild(node, find);
  };
  for (const arg of call.arguments) {
    const guard = find(arg);
    if (guard) return guard;
  }
  return undefined;
}

// Allowed: `import assert from 'node:assert/strict'` (or 'node:assert') and
// nothing else, so every assertion call is spelled `assert.*`.
function badAssertImport(node: ts.Node): boolean {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && ASSERT_MODULES.has(node.moduleSpecifier.text)) {
    const clause = node.importClause;
    return !(clause && !clause.isTypeOnly && clause.name?.text === 'assert' && !clause.namedBindings);
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return ts.isStringLiteral(node.moduleReference.expression) && ASSERT_MODULES.has(node.moduleReference.expression.text);
  }
  if (ts.isCallExpression(node) && node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]) && ASSERT_MODULES.has(node.arguments[0].text)) {
    return ts.isIdentifier(node.expression) ? node.expression.text === 'require' : node.expression.kind === ts.SyntaxKind.ImportKeyword;
  }
  return false;
}

export function scanSource(fileName: string, text: string): ScanResult {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.ES2022, true);
  const lines = text.split(/\r?\n/);
  const file = fileName;
  const hits: Hit[] = [];
  const optOuts: OptOut[] = [];
  const lineOf = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const hit = (pos: number, kind: HitKind) => {
    const line = lineOf(pos);
    hits.push({ file, line, kind, text: (lines[line - 1] ?? '').trim() });
  };

  // Line comments `// lint-allow conditional-assert: <reason>`, found through
  // the comment ranges around every node so a look-alike in a string is not one.
  const allow = new Map<number, { reason: string; used: boolean }>();
  const seenComments = new Set<number>();
  const takeComments = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) {
      if (seenComments.has(r.pos) || r.kind !== ts.SyntaxKind.SingleLineCommentTrivia) continue;
      seenComments.add(r.pos);
      const m = OPT_OUT.exec(text.slice(r.pos, r.end));
      if (!m) continue;
      const reason = m[1].trim();
      const line = lineOf(r.pos);
      if (reason.length < MIN_REASON) {
        hit(r.pos, 'opt-out-reason');
        continue;
      }
      allow.set(line, { reason, used: false });
    }
  };

  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    takeComments(ts.getLeadingCommentRanges(text, node.pos));
    takeComments(ts.getTrailingCommentRanges(text, node.end));
    if (badAssertImport(node)) hit(node.getStart(sf), 'import');
    if (ts.isCallExpression(node) && isAssertionCall(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  takeComments(ts.getLeadingCommentRanges(text, sf.endOfFileToken.pos));

  // One opt-out covers one call: the same line, else the line directly above.
  const consume = (line: number): OptOut | undefined => {
    for (const at of [line, line - 1]) {
      const entry = allow.get(at);
      if (entry && !entry.used) {
        entry.used = true;
        return { file, line, reason: entry.reason };
      }
    }
    return undefined;
  };
  for (const call of calls) {
    // An arg-guard hit ignores the opt-out (#303 F7): the opt-out is for a branch.
    const guard = argumentGuard(call);
    if (guard) hit(guard.getStart(sf), 'arg-guard');
    const kind = whySkippable(call);
    if (!kind) continue;
    const start = call.getStart(sf);
    const out = consume(lineOf(start));
    if (out) optOuts.push(out);
    else hit(start, kind);
  }

  hits.sort((a, b) => a.line - b.line);
  return { hits, optOuts };
}

function listTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (p === join(TEST_DIR, 'fixtures')) return [];
    return statSync(p).isDirectory() ? listTs(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const rel = (file: string) => relative(join(TEST_DIR, '..'), file).split('\\').join('/');
const keyOf = (e: BaselineEntry) => `${e.file}\u0000${e.kind}\u0000${e.text}`;

export interface Verdict {
  reported: Hit[];
  fresh: Hit[];
  stale: BaselineEntry[];
}

// Match hits to baseline entries as a multiset on (file, line text, kind), so a
// line that only moves stays in the baseline and a second copy of the same
// line does not.
export function compareToBaseline(hits: Hit[], baseline: BaselineEntry[]): Verdict {
  const open = new Map<string, number>();
  for (const e of baseline) open.set(keyOf(e), (open.get(keyOf(e)) ?? 0) + 1);
  const reported: Hit[] = [];
  const fresh: Hit[] = [];
  for (const h of hits) {
    const k = keyOf(h);
    const left = open.get(k) ?? 0;
    if (left > 0) {
      open.set(k, left - 1);
      reported.push(h);
    } else fresh.push(h);
  }
  const stale: BaselineEntry[] = [];
  for (const e of baseline) {
    const left = open.get(keyOf(e)) ?? 0;
    if (left > 0) {
      open.set(keyOf(e), left - 1);
      stale.push(e);
    }
  }
  return { reported, fresh, stale };
}

export function scanTree(files: string[], read: (file: string) => string = (f) => readFileSync(f, 'utf8')): { hits: Hit[]; optOuts: OptOut[] } {
  const hits: Hit[] = [];
  const optOuts: OptOut[] = [];
  for (const f of files) {
    const r = scanSource(rel(f), read(f));
    hits.push(...r.hits);
    optOuts.push(...r.optOuts);
  }
  return { hits, optOuts };
}

const where = (h: { file: string; line: number }) => `${h.file}:${h.line}`;
const tag = (h: Hit) => `${where(h)} [${h.kind}] ${h.text}`;
const lineList = (hits: Hit[]) => hits.map((h) => `${h.line}:${h.kind}`);

test('conditional-assert lint: the seed fixture yields the exact file:line list', () => {
  const name = 'bad-conditional-assert.ts.txt';
  const { hits, optOuts } = scanSource(name, readFileSync(join(FIXTURES, name), 'utf8'));
  assert.deepEqual(lineList(hits), [
    '6:if',
    '11:if',
    '13:after-return',
    '16:if',
    '17:if',
    '18:if',
    '21:ternary',
    '22:logical',
    '23:logical',
    '24:logical',
    '29:case',
    '32:case',
    '37:catch',
    '41:if',
    '42:if',
    '45:if',
    '50:after-return',
    '54:opt-out-reason',
    '55:if',
    '59:import',
    '60:import',
    '61:import',
    '62:import',
    '63:arg-guard',
    '64:arg-guard',
    '65:arg-guard',
    '66:arg-guard',
    '67:arg-guard',
    '68:arg-guard',
  ]);
  assert.ok(hits.every((h) => h.file === name));
  assert.deepEqual(optOuts.map((o) => `${o.line}:${o.reason}`), ['57:the guard narrows the type for the next line']);
});

test('conditional-assert lint: the good fixture yields no hit', () => {
  const name = 'good-conditional-assert.ts.txt';
  const { hits, optOuts } = scanSource(name, readFileSync(join(FIXTURES, name), 'utf8'));
  assert.deepEqual(hits.map(tag), []);
  assert.deepEqual(optOuts.map((o) => `${o.line}:${o.reason}`), ['38:fake route answers only for the seeded path']);
});

test('conditional-assert lint: an opt-out covers one call; a short reason is a hit', () => {
  const two = ['import assert from \'node:assert/strict\';', 'declare const x: boolean;', 'if (x) {', '  // lint-allow conditional-assert: the first call is guarded on purpose', '  assert.ok(1); assert.ok(2);', '}', ''].join('\n');
  const r = scanSource('two.ts', two);
  assert.deepEqual(lineList(r.hits), ['5:if']);
  assert.equal(r.optOuts.length, 1);
  const short = scanSource('short.ts', ['import assert from \'node:assert/strict\';', 'declare const x: boolean;', 'if (x) assert.ok(1); // lint-allow conditional-assert: todo', ''].join('\n'));
  assert.deepEqual(lineList(short.hits), ['3:opt-out-reason', '3:if']);
  const inString = scanSource('str.ts', ['import assert from \'node:assert/strict\';', 'declare const x: boolean;', 'const s = "// lint-allow conditional-assert: a reason long enough";', 'if (x) assert.ok(1);', ''].join('\n'));
  assert.deepEqual(lineList(inString.hits), ['4:if']);
});

test('conditional-assert lint: baseline matching reports, fails on a new hit and on a stale entry', () => {
  const h = (line: number, text: string): Hit => ({ file: 'a.ts', line, kind: 'if', text });
  const e = (text: string): BaselineEntry => ({ file: 'a.ts', kind: 'if', text });
  const same = compareToBaseline([h(3, 'if (x) assert.ok(1);')], [e('if (x) assert.ok(1);')]);
  assert.deepEqual([same.reported.length, same.fresh.length, same.stale.length], [1, 0, 0]);
  const moved = compareToBaseline([h(90, 'if (x) assert.ok(1);')], [e('if (x) assert.ok(1);')]);
  assert.deepEqual([moved.reported.length, moved.fresh.length, moved.stale.length], [1, 0, 0]);
  const added = compareToBaseline([h(3, 'if (x) assert.ok(1);'), h(4, 'if (x) assert.ok(1);')], [e('if (x) assert.ok(1);')]);
  assert.deepEqual([added.reported.length, added.fresh.map(where)], [1, ['a.ts:4']]);
  const gone = compareToBaseline([], [e('if (x) assert.ok(1);')]);
  assert.deepEqual([gone.reported.length, gone.fresh.length, gone.stale.length], [0, 0, 1]);
});

test('conditional-assert lint: test/**/*.ts has no conditional assertion outside the baseline', () => {
  const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as BaselineEntry[];
  const { hits, optOuts } = scanTree(listTs(TEST_DIR).sort());
  const verdict = compareToBaseline(hits, baseline);
  for (const o of optOuts) console.log(`OPT-OUT ${where(o)}: ${o.reason}`);
  for (const h of verdict.reported) console.log(`REPORT ${tag(h)}`);
  assert.deepEqual(
    verdict.fresh.map((h) => `FAIL ${tag(h)}`),
    [],
    'a new conditional assertion: assert unconditionally, or add `// lint-allow conditional-assert: <reason>`',
  );
  assert.deepEqual(
    verdict.stale.map((e) => `STALE ${e.file} [${e.kind}] ${e.text}`),
    [],
    'a baseline entry has no hit: remove it from conditional-assert-baseline.json',
  );
});
