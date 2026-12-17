import { cases } from '../test/cases.mjs'

// A proposed human interpretation, independent of the current rule result.
// Keep IDs stable. Change the rationale when the proposed label changes.
const descriptions = [
  'The method combines first and last names for display without reading any instance fields.',
  'The method combines the instance prefix with the result of another method.',
  'A standalone function produces the same display name.',
  'The static method also builds a display name.',
  'The method returns functions. Their return values tell us little about the role of the outer method.',
  'The arrow function reads the prefix through the enclosing method’s this binding.',
  'The nested function uses its own this binding to format the output.',
  'The function returns the stored name unchanged. Its name alone is insufficient evidence.',
  'Adding two numbers produces a number.',
  'We need the external implementation to tell whether this function formats its input.',
  'One branch returns a constant. The other builds a string.',
  'The return value is independent of the input.',
]
export const fixtures = cases.map((c, i) => ({
  id: c.id, target: c.target, source: c.source, group: 'Basics',
  expected: c.verdict, rationale: descriptions[i],
}))

function group(group, rows) {
  for (const [id, target, expected, rationale, source] of rows) {
    fixtures.push({ id, target, group, expected, rationale, source })
  }
}
const yes = 'supported', no = 'rejected', open = 'undecided'
group('Display formatting', [
  ['greeting', 'greet', yes, 'The greeting embeds a name in a sentence.',
    'function greet(name: string) {\n  return `Hello, ${name}!`\n}'],
  ['units', 'distance', yes, 'The function adds a unit to the numeric value.',
    'const distance = (meters: number) => meters + " m"'],
  ['address', 'postalLine', yes, 'Two fields form a single address line.',
    'function postalLine({ zip, city }: Address) {\n  return `${zip} ${city}`\n}'],
  ['score', 'score', yes, 'The function displays the ratio of hits to attempts.',
    'const score = (hits: number, total: number) =>\n  `${hits}/${total}`'],
  ['currency', 'price', yes, 'The function rounds the amount and adds a currency symbol. The rule has limited information about method calls.',
    'function price(n: number) {\n  return n.toFixed(2) + " €"\n}'],
  ['alias', 'salutation', yes, 'The local variable already contains the complete greeting.',
    'function salutation(user: User) {\n  const text = `Hello ${user.name}`\n  return text\n}'],
  ['branches', 'countLabel', yes, 'Both return expressions display the file count.',
    'function countLabel(n: number) {\n  if (n === 1) return n + " file"\n  return n + " files"\n}'],
  ['fallback', 'nickname', yes, 'The fallback name is part of the display logic.',
    'const nickname = (name?: string) =>\n  name ? `@${name}` : "Guest"'],
  ['unicode', 'badge', yes, 'Unicode characters frame the name.',
    'const badge = (name: string) => `🌱 ${name} ✓`'],
])
group('Other roles', [
  ['predicate', 'isAdult', no, 'The comparison produces a boolean.',
    'function isAdult(age: number) {\n  return age >= 18\n}'],
  ['mapper', 'toDto', no, 'The function creates a data transfer object.',
    'const toDto = (u: User) => ({ id: u.id, name: u.name })'],
  ['selector', 'first', no, 'The function selects the first item unchanged.',
    'function first<T>(items: T[]) {\n  return items[0]\n}'],
  ['factory', 'newPoint', no, 'The function creates a new point.',
    'const newPoint = (x: number, y: number) => ({ x, y })'],
  ['mutation', 'rename', no, 'The function modifies the input without returning display text.',
    'function rename(user: User, name: string) {\n  user.name = name\n}'],
  ['validator', 'validate', no, 'The error message appears only when the function throws. The function returns a boolean on success.',
    'function validate(n: number) {\n  if (n < 0) throw Error(`Invalid: ${n}`)\n  return true\n}'],
  ['tax', 'tax', no, 'The formula calculates a tax amount.',
    'const tax = (amount: number) => amount * 0.19'],
  ['sort', 'compare', no, 'The difference determines the sort order.',
    'const compare = (a: number, b: number) => a - b'],
  ['forward', 'fetchOne', open, 'The external dependency’s signature is unavailable.',
    'function fetchOne(id: string) {\n  return repository.get(id)\n}'],
])
group('Classes and binding', [
  ['getter', 'caption', yes, 'The getter displays the item number with a prefix.',
    'class Item {\n  id = 42\n  get caption() { return "#" + this.id }\n}'],
  ['field', 'display', yes, 'The class field holds an arrow function that captures the instance through lexical this.',
    'class Team {\n  name = "North"\n  display = (n: number) => `${this.name} (${n})`\n}'],
  ['static-field', 'heading', yes, 'The static field uses the class prefix.',
    'class Title {\n  static prefix = "Chapter "\n  static heading = (n: number) => this.prefix + n\n}'],
  ['reader', 'getName', no, 'The method returns a stored value unchanged.',
    'class User {\n  name = "Alex"\n  getName() { return this.name }\n}'],
  ['closure', 'inner', yes, 'The message includes a parameter captured from the outer function.',
    'function make(prefix: string) {\n  return function inner() { return `${prefix}!` }\n}'],
  ['super', 'heading', yes, 'The derived class adds punctuation to the base class title.',
    'class Base { title() { return "Info" } }\nclass Detail extends Base {\n  heading() { return super.title() + "!" }\n}'],
  ['shadow', 'show', no, 'A block variable shadows the parameter. The function still returns the original input.',
    'function show(x: string) {\n  { const x = "local"; log(x) }\n  return x\n}'],
  ['object', 'describe', yes, 'The object method appends a unit.',
    'const meter = {\n  unit: "cm",\n  describe(n: number) { return `${n} ${this.unit}` }\n}'],
  ['setter', 'value', no, 'The setter stores the input.',
    'class Box {\n  raw = ""\n  set value(v: string) { this.raw = v }\n}'],
])
group('Edge cases', [
  ['url', 'userUrl', no, 'This example assumes the URL is for navigation. Should building it count as formatting?',
    'const userUrl = (id: string) => `/users/${id}`'],
  ['key', 'cacheKey', no, 'The cache key combines values for internal use.',
    'const cacheKey = (tenant: string, id: number) =>\n  `${tenant}:${id}`'],
  ['identity', 'asText', open, 'Does converting a value to a string count as formatting on its own?',
    'const asText = (n: number) => `${n}`'],
  ['opaque', 'combine', open, 'Without type information, the plus operator could add numbers or concatenate strings.',
    'function combine(a, b) { return a + b }'],
  ['wrapped', 'label', yes, 'The type assertion leaves the display text unchanged.',
    'const label = (n: number) => ("No. " + n) as string'],
  ['side-effect', 'withCounter', yes, 'Incrementing the counter is a side effect. The function also formats its return value.',
    'let calls = 0\nfunction withCounter(x: string) {\n  calls++\n  return "Value: " + x\n}'],
  ['async', 'welcome', yes, 'The async function returns a greeting.',
    'async function welcome(name: string) {\n  return "Hello " + name\n}'],
  ['json', 'serialize', no, 'The function serializes data for transfer.',
    'const serialize = (data: unknown) => JSON.stringify(data)'],
  ['unknown-method', 'transform', open, 'The method name alone does not establish its role.',
    'const transform = (value: Token) => value.render()'],
])
