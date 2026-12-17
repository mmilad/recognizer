import ts from 'typescript'
import { span, unwrap } from './returns.ts'
import type { Behavior, Output } from './roles.ts'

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
      if (ts.isPropertyAccessExpression(callee)) {
        const method = callee.name.text
        if (callee.getText() === 'Object.fromEntries') return 'map'
        if (['JSON.parse', 'JSON.stringify'].includes(callee.getText())) return 'transform'
        if (method === 'map' && x.arguments.length) return 'map'
        if (
          /^(trim|trimStart|trimEnd|replace|replaceAll|toLowerCase|toUpperCase|slice|split|filter|flat|flatMap|reverse|join|normalize)$/.test(
            method,
          )
        )
          return 'transform'
        if (/^(every|some|includes|test|has|isArray|isFinite|isInteger)$/.test(method)) return 'boolean'
        if (/^(find|at|findLast)$/.test(method)) return 'selection'
        if (ts.isIdentifier(callee.expression) && callee.expression.text === 'Math') return 'arithmetic'
      }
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
