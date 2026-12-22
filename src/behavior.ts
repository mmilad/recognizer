import ts from 'typescript'
import { span, unwrap } from './returns.ts'
import type { Behavior, Output } from './roles.ts'
import { methodOutput, methodResult, namespaceReceiver, receiverOfTypeName, type Receiver } from './methods.ts'

// A name declared in the analyzed source, as opposed to an unresolved global.
const local = (symbol: ts.Symbol | undefined) => !!symbol?.declarations?.length

function receiverOfType(node: ts.TypeNode, checker: ts.TypeChecker, depth: number): Receiver {
  if (depth > 8) return 'unknown'
  if (ts.isArrayTypeNode(node) || ts.isTupleTypeNode(node)) return 'array'
  if (ts.isParenthesizedTypeNode(node)) return receiverOfType(node.type, checker, depth + 1)
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword)
    return receiverOfType(node.type, checker, depth + 1)
  if (node.kind === ts.SyntaxKind.StringKeyword) return 'string'
  if (node.kind === ts.SyntaxKind.NumberKeyword) return 'number'
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return 'boolean'
  if (ts.isTypeLiteralNode(node)) return 'object'
  if (ts.isUnionTypeNode(node)) {
    const kinds = new Set(
      node.types
        .filter((t) => !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword) &&
          t.kind !== ts.SyntaxKind.UndefinedKeyword)
        .map((t) => receiverOfType(t, checker, depth + 1)),
    )
    return kinds.size === 1 ? [...kinds][0]! : 'unknown'
  }
  if (ts.isTypeReferenceNode(node)) {
    const symbol = checker.getSymbolAtLocation(node.typeName)
    if (!local(symbol)) return ts.isIdentifier(node.typeName) ? receiverOfTypeName(node.typeName.text) : 'unknown'
    const alias = symbol!.declarations!.find(ts.isTypeAliasDeclaration)
    return alias ? receiverOfType(alias.type, checker, depth + 1) : 'object'
  }
  return 'unknown'
}

// What is known about the receiver of a method call, from syntax and annotations.
export function receiverOf(e: ts.Expression, checker: ts.TypeChecker, depth = 0): Receiver {
  const x = unwrap(e)
  if (depth > 8) return 'unknown'
  if (ts.isArrayLiteralExpression(x)) return 'array'
  if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x) || ts.isTemplateExpression(x)) return 'string'
  if (ts.isRegularExpressionLiteral(x)) return 'regexp'
  if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression))
    return methodResult(receiverOf(x.expression.expression, checker, depth + 1), x.expression.name.text)
  const flags = checker.getTypeAtLocation(x).flags
  if (flags & ts.TypeFlags.StringLike) return 'string'
  if (flags & ts.TypeFlags.NumberLike) return 'number'
  if (flags & ts.TypeFlags.BooleanLike) return 'boolean'
  if (!ts.isIdentifier(x) && !ts.isPropertyAccessExpression(x)) return 'unknown'
  const symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(x) ? x.name : x)
  if (!local(symbol)) return ts.isIdentifier(x) ? namespaceReceiver(x.text) : 'unknown'
  const declaration = symbol!.valueDeclaration
  if (
    declaration &&
    (ts.isParameter(declaration) || ts.isVariableDeclaration(declaration) ||
      ts.isPropertyDeclaration(declaration) || ts.isPropertySignature(declaration))
  ) {
    if (declaration.type) return receiverOfType(declaration.type, checker, depth + 1)
    // Only a binding that cannot be reassigned keeps its initializer's kind.
    const fixed = ts.isVariableDeclaration(declaration)
      ? !!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const)
      : ts.isPropertyDeclaration(declaration) &&
        !!ts.getModifiers(declaration)?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword)
    if (fixed && 'initializer' in declaration && declaration.initializer)
      return receiverOf(declaration.initializer, checker, depth + 1)
  }
  return 'unknown'
}

// Summarize the current callable only. No execution or interprocedural assumptions.
export function behaviorOf(
  fn: ts.FunctionLikeDeclaration & { body: ts.ConciseBody },
  checker: ts.TypeChecker,
  parameters: Set<ts.Symbol>,
): Behavior {
  const b: Behavior = {
    async: !!ts.getModifiers(fn)?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword),
    calls: [],
    writes: [],
    throws: [],
    branches: [],
    awaits: [],
    outputs: [],
  }
  const K = ts.SyntaxKind
  function input(e: ts.Expression): boolean {
    const x = unwrap(e)
    if (ts.isIdentifier(x)) {
      const symbol = checker.getSymbolAtLocation(x)
      return !!symbol && parameters.has(symbol)
    }
    if (ts.isElementAccessExpression(x) || ts.isPropertyAccessExpression(x)) return input(x.expression)
    return x.kind === K.ThisKeyword || x.kind === K.SuperKeyword
  }

  function output(expr: ts.Expression): Output {
    const x = unwrap(expr)
    const type = checker.getTypeAtLocation(x).flags
    if (ts.isAwaitExpression(x)) return output(x.expression)
    if (ts.isNewExpression(x)) return 'new'
    if (ts.isFunctionExpression(x) || ts.isArrowFunction(x)) return 'function'
    if (ts.isObjectLiteralExpression(x)) {
      const projected = x.properties.some((p) => {
        if (ts.isSpreadAssignment(p)) return input(p.expression)
        if (!ts.isPropertyAssignment(p)) return false
        const value = unwrap(p.initializer)
        return (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) && input(value)
      })
      return projected ? 'mapped-record' : 'record'
    }
    if (ts.isArrayLiteralExpression(x)) {
      if (x.elements.some(ts.isSpreadElement)) return 'transform'
      if (x.elements.length && x.elements.every((e) => ts.isPropertyAccessExpression(e) && input(e)))
        return 'mapped-record'
      return 'array'
    }
    if (ts.isCallExpression(x)) {
      const callee = x.expression
      // A method name counts only on a receiver of the matching standard type.
      if (ts.isPropertyAccessExpression(callee))
        return methodOutput(receiverOf(callee.expression, checker), callee.name.text, x.arguments.length) ?? 'call'
      return 'call'
    }
    if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
      if (input(x)) return 'selection'
    }
    if (x.kind === K.TrueKeyword || x.kind === K.FalseKeyword) return 'boolean-literal'
    if (type & ts.TypeFlags.BooleanLike) return 'boolean'
    if (ts.isBinaryExpression(x)) {
      const op = x.operatorToken.kind
      if (op === K.QuestionQuestionToken && output(x.left) === 'selection' && output(x.right) === 'selection')
        return 'selection'
      if (
        (op === K.AmpersandAmpersandToken || op === K.BarBarToken) &&
        output(x.left) === 'boolean' &&
        output(x.right) === 'boolean'
      )
        return 'boolean'
      if (op === K.PlusToken && type & ts.TypeFlags.StringLike) return 'string'
      if (
        [K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken].includes(op) ||
        (op === K.PlusToken && !!(type & (ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike)))
      )
        return 'arithmetic'
    }
    if (ts.isTemplateExpression(x)) return 'string'
    if (ts.isLiteralExpression(x) || x.kind === K.NullKeyword) return 'constant'
    if (ts.isIdentifier(x) && input(x)) {
      const declaration = checker.getSymbolAtLocation(x)?.valueDeclaration
      return declaration && ts.isBindingElement(declaration) ? 'selection' : 'identity'
    }
    return 'unknown'
  }

  function addReturn(expr: ts.Expression) {
    const x = unwrap(expr)
    if (ts.isConditionalExpression(x)) {
      addReturn(x.whenTrue)
      addReturn(x.whenFalse)
    } else b.outputs.push({ kind: output(x), span: span(x) })
  }
  const standaloneCall =
    ts.isBlock(fn.body) && fn.body.statements.length === 1 && ts.isExpressionStatement(fn.body.statements[0]!)
      ? fn.body.statements[0].expression
      : undefined
  function visit(n: ts.Node) {
    if (ts.isTypeNode(n) || ts.isFunctionLike(n) || ts.isClassLike(n)) return
    if (ts.isCallExpression(n)) {
      b.calls.push({
        callee: n.expression.getText(),
        span: span(n),
        soleStatement: standaloneCall === n,
        inCondition: !!ts.findAncestor(
          n,
          (parent) =>
            (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
            parent.expression.pos <= n.pos &&
            parent.expression.end >= n.end,
        ),
        forwards: n.arguments.every((a) => input(a) || (ts.isSpreadElement(a) && input(a.expression))),
      })
    }
    if (ts.isThrowStatement(n)) b.throws.push(span(n))
    if (ts.isAwaitExpression(n)) b.awaits.push(span(n))
    if (ts.isIfStatement(n) || ts.isConditionalExpression(n) || ts.isSwitchStatement(n))
      b.branches.push(span(n))
    if (
      ts.isPostfixUnaryExpression(n) ||
      ts.isDeleteExpression(n) ||
      (ts.isPrefixUnaryExpression(n) && [K.PlusPlusToken, K.MinusMinusToken].includes(n.operator)) ||
      (ts.isBinaryExpression(n) &&
        n.operatorToken.kind >= K.FirstAssignment &&
        n.operatorToken.kind <= K.LastAssignment)
    ) {
      b.writes.push(span(n))
    }
    if (ts.isReturnStatement(n)) {
      if (n.expression) addReturn(n.expression)
      else b.outputs.push({ kind: 'void', span: span(n) })
    }
    ts.forEachChild(n, visit)
  }
  if (!ts.isBlock(fn.body)) addReturn(fn.body)
  visit(fn.body)
  return b
}
