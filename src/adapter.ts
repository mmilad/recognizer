import { behaviorOf } from './behavior.ts'
import type { Behavior } from './roles.ts'
import ts from 'typescript'
import type { FormatterInput, Span } from './classifier.ts'
import { describeReturn, span } from './returns.ts'

type Access = {
  source: 'parameter' | 'this' | 'super'
  path: string
  action: 'read' | 'write' | 'read-write' | 'call' | 'forward'
  span: Span
}

export type Profile = FormatterInput & {
  behavior: Behavior
  id: string
  name: string
  span: Span
  kind: 'function' | 'expression' | 'arrow' | 'method' | 'constructor' | 'getter' | 'setter'
  static: boolean
  classField: boolean
  parentId: string | null
  owner: string | null
  receiver: 'own' | 'lexical'
  accesses: Access[]
  receiverCaptures: Span[]
}

type Callable = ts.FunctionLikeDeclaration & { body: ts.ConciseBody }

function callable(node: ts.Node): node is Callable {
  return ts.isFunctionLike(node) && 'body' in node && !!node.body
}

function kindOf(fn: Callable): Profile['kind'] {
  if (ts.isArrowFunction(fn)) return 'arrow'
  if (ts.isFunctionExpression(fn)) return 'expression'
  if (ts.isConstructorDeclaration(fn)) return 'constructor'
  if (ts.isGetAccessor(fn)) return 'getter'
  if (ts.isSetAccessor(fn)) return 'setter'
  return ts.isMethodDeclaration(fn) ? 'method' : 'function'
}

function nameOf(fn: Callable): string {
  if (ts.isConstructorDeclaration(fn)) return 'constructor'
  if (fn.name) return fn.name.getText()
  const p = fn.parent
  if (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p)) {
    return p.name.getText()
  }
  return '<anonymous>'
}

function actionOf(expr: ts.Expression): Access['action'] {
  const p = expr.parent
  if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
    return p.expression === expr ? 'call' : 'forward'
  }
  if (ts.isDeleteExpression(p)) return 'write'
  if (ts.isBinaryExpression(p) && p.left === expr &&
      p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
    return p.operatorToken.kind === ts.SyntaxKind.EqualsToken ? 'write' : 'read-write'
  }
  if (ts.isPostfixUnaryExpression(p) || (ts.isPrefixUnaryExpression(p) &&
      (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken))) {
    return 'read-write'
  }
  return 'read'
}

function access(root: ts.Expression, source: Access['source']): Access {
  let expr = root
  while (true) {
    const p = expr.parent
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p) ||
         ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) ||
         ts.isAsExpression(p)) && p.expression === expr) expr = p
    else break
  }
  return { source, path: expr.getText(), action: actionOf(expr), span: span(expr) }
}

function extract(fn: Callable, checker: ts.TypeChecker, profiles: Map<ts.Node, Profile>): Profile {
  const parameters = new Set<ts.Symbol>()
  function bind(name: ts.BindingName) {
    if (ts.isIdentifier(name)) {
      const sym = checker.getSymbolAtLocation(name)
      if (sym) parameters.add(sym)
    } else {
      for (const part of name.elements) if (ts.isBindingElement(part)) bind(part.name)
    }
  }
  for (const parameter of fn.parameters) bind(parameter.name)

  const parent = ts.findAncestor(fn.parent, callable)
  const field = ts.isPropertyDeclaration(fn.parent) && fn.parent.initializer === fn ? fn.parent : undefined
  const member = field ?? fn
  const owner = ts.isClassLike(member.parent) ? member.parent.name?.text ?? '<anonymous>' : null
  const name = nameOf(fn)
  const profile: Profile = {
    behavior: behaviorOf(fn, checker, parameters),
    version: 1, id: name + '@' + fn.getStart(), name, span: span(fn),
    kind: kindOf(fn), classField: !!field,
    static: !!ts.getModifiers(member)?.some(m => m.kind === ts.SyntaxKind.StaticKeyword),
    parentId: parent ? profiles.get(parent)?.id ?? null : null, owner,
    receiver: ts.isArrowFunction(fn) ? 'lexical' : 'own',
    accesses: [], receiverCaptures: [], returns: [],
  }

  function recordReceiver(node: ts.Node) {
    profile.accesses.push(access(node as ts.Expression, node.kind === ts.SyntaxKind.ThisKeyword ? 'this' : 'super'))
    // Arrows share a receiver until the nearest ordinary callable or class boundary.
    if (!ts.isArrowFunction(fn)) return
    for (let p: ts.Node = fn.parent; p; p = p.parent) {
      if (ts.isClassLike(p)) break
      if (!callable(p)) continue
      profiles.get(p)?.receiverCaptures.push(span(node))
      if (!ts.isArrowFunction(p)) break
    }
  }

  function visit(node: ts.Node) {
    if (ts.isTypeNode(node) || ts.isFunctionLike(node) || ts.isClassLike(node)) return
    if (node.kind === ts.SyntaxKind.ThisKeyword || node.kind === ts.SyntaxKind.SuperKeyword) {
      recordReceiver(node)
    } else if (ts.isIdentifier(node)) {
      const sym = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node)
      if (sym && parameters.has(sym)) profile.accesses.push(access(node, 'parameter'))
    } else if (ts.isReturnStatement(node)) {
      profile.returns.push(node.expression
        ? describeReturn(node.expression, checker, parameters)
        : { span: span(node), shape: 'other', input: false })
    }
    ts.forEachChild(node, visit)
  }
  for (const param of fn.parameters) if (param.initializer) visit(param.initializer)
  if (!ts.isBlock(fn.body)) profile.returns.push(describeReturn(fn.body, checker, parameters))
  visit(fn.body)
  return profile
}

export function extractProfiles(source: string): Profile[] {
  const file = ts.createSourceFile('input.ts', source, ts.ScriptTarget.Latest, true)
  const options = { noLib: true, noResolve: true, strict: true, types: [] }
  // Serve just the supplied source. Never execute it or load imports from disk.
  const host: ts.CompilerHost = {
    getSourceFile: path => path === file.fileName ? file : undefined,
    getDefaultLibFileName: () => '', writeFile: () => {}, getCurrentDirectory: () => '',
    getCanonicalFileName: path => path, useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n', fileExists: path => path === file.fileName,
    readFile: path => path === file.fileName ? source : undefined,
  }
  const program = ts.createProgram([file.fileName], options, host)
  const [error] = program.getSyntacticDiagnostics(file)
  if (error) throw new SyntaxError(ts.flattenDiagnosticMessageText(error.messageText, '\n') +
    ' at offset ' + error.start)
  const checker = program.getTypeChecker()
  const profiles = new Map<ts.Node, Profile>()
  function scan(node: ts.Node) {
    if (callable(node)) profiles.set(node, extract(node, checker, profiles))
    ts.forEachChild(node, scan)
  }
  scan(file)
  return [...profiles.values()]
}
