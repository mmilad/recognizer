// Standard-library method semantics shared by the TypeScript and Lira adapters.
// A method name only counts when the receiver is known to be the matching
// standard type. `catalog.map(id)` on a lookup object, `svc.test(x)` returning
// text or `svc.map(x)` on an unknown external stay plain calls: a role must
// never rest on a name alone. This module has no runtime imports.
import type { Output } from './roles.ts'

// What is known about the value a method is called on.
// 'object' is a known non-collection value, such as a locally declared type.
export type Receiver =
  | 'array'
  | 'string'
  | 'number'
  | 'boolean'
  | 'regexp'
  | 'set'
  | 'map'
  | 'object'
  | 'namespace:Math'
  | 'namespace:JSON'
  | 'namespace:Object'
  | 'namespace:Array'
  | 'namespace:Number'
  | 'unknown'

const ARRAY_TRANSFORM = new Set(['filter', 'flat', 'flatMap', 'reverse', 'join', 'slice'])
const ARRAY_BOOLEAN = new Set(['every', 'some', 'includes'])
const ARRAY_SELECT = new Set(['find', 'at', 'findLast'])
const STRING_TRANSFORM = new Set([
  'trim', 'trimStart', 'trimEnd', 'replace', 'replaceAll', 'toLowerCase', 'toUpperCase', 'slice', 'split', 'normalize',
])
const NAMESPACES = new Set(['Math', 'JSON', 'Object', 'Array', 'Number'])

// Global namespaces a standard runtime provides, when the name is not rebound.
export function namespaceReceiver(name: string): Receiver {
  return NAMESPACES.has(name) ? (('namespace:' + name) as Receiver) : 'unknown'
}

// Output category of `receiver.method(args)`, or undefined for an ordinary call.
export function methodOutput(receiver: Receiver, method: string, argCount: number): Output | undefined {
  switch (receiver) {
    case 'array':
      if (method === 'map') return argCount ? 'map' : undefined
      if (ARRAY_TRANSFORM.has(method)) return 'transform'
      if (ARRAY_BOOLEAN.has(method)) return 'boolean'
      if (ARRAY_SELECT.has(method)) return 'selection'
      return undefined
    case 'string':
      if (STRING_TRANSFORM.has(method)) return 'transform'
      if (method === 'includes') return 'boolean'
      if (method === 'at') return 'selection'
      return undefined
    case 'regexp':
      return method === 'test' ? 'boolean' : undefined
    case 'set':
    case 'map':
      return method === 'has' ? 'boolean' : undefined
    case 'namespace:Math':
      return 'arithmetic'
    case 'namespace:JSON':
      return method === 'parse' || method === 'stringify' ? 'transform' : undefined
    case 'namespace:Object':
      return method === 'fromEntries' ? 'map' : undefined
    case 'namespace:Array':
      return method === 'isArray' ? 'boolean' : undefined
    case 'namespace:Number':
      return method === 'isFinite' || method === 'isInteger' ? 'boolean' : undefined
    default:
      return undefined
  }
}

// Receiver of a chained call such as `key.trim().toLowerCase()`.
export function methodResult(receiver: Receiver, method: string): Receiver {
  if (receiver === 'string') {
    if (method === 'split') return 'array'
    if (STRING_TRANSFORM.has(method)) return 'string'
  }
  if (receiver === 'array') {
    if (method === 'join') return 'string'
    if (['map', 'filter', 'flat', 'flatMap', 'reverse', 'slice', 'concat'].includes(method)) return 'array'
  }
  if (receiver === 'namespace:Object' && ['keys', 'values', 'entries'].includes(method)) return 'array'
  if (receiver === 'namespace:JSON' && method === 'stringify') return 'string'
  return 'unknown'
}

// Standard type names written in a type annotation, when not declared locally.
export function receiverOfTypeName(name: string): Receiver {
  if (name === 'Array' || name === 'ReadonlyArray') return 'array'
  if (name === 'Set' || name === 'ReadonlySet' || name === 'WeakSet') return 'set'
  if (name === 'Map' || name === 'ReadonlyMap' || name === 'WeakMap') return 'map'
  if (name === 'RegExp') return 'regexp'
  if (name === 'String') return 'string'
  return 'unknown'
}

// Type annotation text, as Lira keeps unmodeled TypeScript types.
export function receiverOfTypeText(text: string, local: (name: string) => boolean): Receiver {
  const t = text.trim()
  if (!t.includes('|') && (/^(readonly\s+)?\S.*\[\]$/.test(t) || /^\[.*\]$/.test(t))) return 'array'
  const generic = /^([A-Za-z_$][\w$]*)\s*</.exec(t)
  const name = generic?.[1] ?? (/^[A-Za-z_$][\w$]*$/.test(t) ? t : undefined)
  if (!name || local(name)) return 'unknown'
  if (name === 'string') return 'string'
  if (name === 'number') return 'number'
  return receiverOfTypeName(name)
}
