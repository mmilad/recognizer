import ts from 'typescript'
import type { ReturnFact, Span } from './classifier.ts'

export function span(node: ts.Node): Span {
  return { start: node.getStart(), end: node.end }
}

export function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) ||
         ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) ||
         ts.isTypeAssertionExpression(node)) node = node.expression
  return node
}

function literal(node: ts.Expression): boolean {
  return ts.isLiteralExpression(node) || node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword || node.kind === ts.SyntaxKind.NullKeyword
}

// Only follow operands that contribute directly to the returned string.
// An arbitrary call may ignore its arguments, even if it returns a string.
export function describeReturn(
  expression: ts.Expression,
  checker: ts.TypeChecker,
  parameters: Set<ts.Symbol>,
): ReturnFact {
  const node = unwrap(expression)
  const range = span(expression)
  const type = checker.getTypeAtLocation(node)
  function inputOf(expr: ts.Expression): ReturnFact['input'] {
    const value = unwrap(expr)
    if (literal(value)) return false
    if (value.kind === ts.SyntaxKind.ThisKeyword) return true
    if (ts.isIdentifier(value)) {
      const symbol = checker.getSymbolAtLocation(value)
      return symbol && parameters.has(symbol) ? true : 'unknown'
    }
    if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
      return inputOf(value.expression)
    }
    let parts: ts.Expression[]
    if (ts.isTemplateExpression(value)) parts = value.templateSpans.map(s => s.expression)
    else if (ts.isBinaryExpression(value)) parts = [value.left, value.right]
    else return 'unknown'
    const inputs = parts.map(inputOf)
    return inputs.includes(true) ? true : inputs.includes('unknown') ? 'unknown' : false
  }

  const input = inputOf(node)
  if (literal(node)) return { span: range, shape: 'constant', input }
  if (ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
       (type.flags & ts.TypeFlags.StringLike))) {
    return { span: range, shape: 'string-composition', input }
  }
  if (input === true && (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node))) return { span: range, shape: 'projection', input }
  if (type.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike)) {
    return { span: range, shape: 'other', input }
  }
  return { span: range, shape: 'unknown', input }
}
