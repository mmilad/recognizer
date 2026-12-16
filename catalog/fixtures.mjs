import { cases } from '../test/cases.mjs'

// A proposed human interpretation, independent of the current rule result.
// Keep IDs stable. Change the rationale when the proposed label changes.
const descriptions = [
  'Vor- und Nachname werden für die Anzeige verbunden. Die Methode greift dabei auf kein Instanzfeld zu.',
  'Das Präfix der Instanz wird mit dem Ergebnis einer weiteren Methode kombiniert.',
  'Dieselbe Namensdarstellung funktioniert auch als freie Funktion.',
  'Die statische Methode baut ebenfalls einen Anzeigenamen.',
  'Die Methode gibt Funktionen zurück. Ihre eigene Rolle lässt sich aus den Rückgaben der Kinder nicht ableiten.',
  'Die Arrow Function übernimmt das Präfix über das äußere this.',
  'Die verschachtelte Funktion verwendet ihr eigenes this zur Darstellung.',
  'Der Name wird unverändert gelesen. Der Funktionsname allein ist kein Beleg.',
  'Die Addition zweier Zahlen liefert eine Zahl.',
  'Ohne die externe Implementierung ist die Darstellung unklar.',
  'Ein Zweig liefert eine Konstante, der andere setzt einen String zusammen.',
  'Der Rückgabewert ist unabhängig von der Eingabe.',
]
export const fixtures = cases.map((c, i) => ({
  id: c.id, target: c.target, source: c.source, group: 'Grundfälle',
  expected: c.verdict, rationale: descriptions[i],
}))

function group(group, rows) {
  for (const [id, target, expected, rationale, source] of rows) {
    fixtures.push({ id, target, group, expected, rationale, source })
  }
}
const yes = 'supported', no = 'rejected', open = 'undecided'
group('Darstellung', [
  ['greeting', 'greet', yes, 'Die Begrüßung bettet einen Namen in einen Satz ein.',
    'function greet(name: string) {\n  return `Hallo, ${name}!`\n}'],
  ['units', 'distance', yes, 'Der Zahlenwert bekommt eine sichtbare Einheit.',
    'const distance = (meters: number) => meters + " m"'],
  ['address', 'postalLine', yes, 'Zwei Felder bilden eine Zeile der Anschrift.',
    'function postalLine({ zip, city }: Address) {\n  return `${zip} ${city}`\n}'],
  ['score', 'score', yes, 'Die Funktion zeigt ein Verhältnis zweier Werte.',
    'const score = (hits: number, total: number) =>\n  `${hits}/${total}`'],
  ['currency', 'price', yes, 'Der Betrag wird gerundet und bekommt eine Währung. Die Regel weiß wenig über Methodenaufrufe.',
    'function price(n: number) {\n  return n.toFixed(2) + " €"\n}'],
  ['alias', 'salutation', yes, 'Der lokale Zwischenwert enthält bereits die fertige Anrede.',
    'function salutation(user: User) {\n  const text = `Hallo ${user.name}`\n  return text\n}'],
  ['branches', 'countLabel', yes, 'Beide expliziten Rückgaben stellen die Anzahl dar.',
    'function countLabel(n: number) {\n  if (n === 1) return n + " Datei"\n  return n + " Dateien"\n}'],
  ['fallback', 'nickname', yes, 'Auch der Ersatzname ist Teil der Darstellung.',
    'const nickname = (name?: string) =>\n  name ? `@${name}` : "Gast"'],
  ['unicode', 'badge', yes, 'Unicode-Zeichen rahmen einen Namen ein.',
    'const badge = (name: string) => `🌱 ${name} ✓`'],
])
group('Andere Rollen', [
  ['predicate', 'isAdult', no, 'Der Vergleich liefert eine Entscheidung.',
    'function isAdult(age: number) {\n  return age >= 18\n}'],
  ['mapper', 'toDto', no, 'Die Funktion erzeugt ein Objekt für die Datenübertragung.',
    'const toDto = (u: User) => ({ id: u.id, name: u.name })'],
  ['selector', 'first', no, 'Das erste Element wird unverändert ausgewählt.',
    'function first<T>(items: T[]) {\n  return items[0]\n}'],
  ['factory', 'newPoint', no, 'Hier wird ein neuer Punkt erzeugt.',
    'const newPoint = (x: number, y: number) => ({ x, y })'],
  ['mutation', 'rename', no, 'Die Eingabe wird verändert, ohne einen Anzeigetext zurückzugeben.',
    'function rename(user: User, name: string) {\n  user.name = name\n}'],
  ['validator', 'validate', no, 'Die Fehlermeldung im throw ist kein formatierter Rückgabewert.',
    'function validate(n: number) {\n  if (n < 0) throw Error(`Invalid: ${n}`)\n  return true\n}'],
  ['tax', 'tax', no, 'Die Formel berechnet einen Betrag.',
    'const tax = (amount: number) => amount * 0.19'],
  ['sort', 'compare', no, 'Die Differenz bestimmt die Sortierreihenfolge.',
    'const compare = (a: number, b: number) => a - b'],
  ['forward', 'fetchOne', open, 'Die Signatur der externen Abhängigkeit fehlt.',
    'function fetchOne(id: string) {\n  return repository.get(id)\n}'],
])
group('Klassen & Bindung', [
  ['getter', 'caption', yes, 'Der Getter stellt die Artikelnummer mit Präfix dar.',
    'class Item {\n  id = 42\n  get caption() { return "#" + this.id }\n}'],
  ['field', 'display', yes, 'Das Klassenfeld hält eine Arrow Function mit lexikalischem this.',
    'class Team {\n  name = "Nord"\n  display = (n: number) => `${this.name} (${n})`\n}'],
  ['static-field', 'heading', yes, 'Das statische Feld verwendet das Präfix der Klasse.',
    'class Title {\n  static prefix = "Kapitel "\n  static heading = (n: number) => this.prefix + n\n}'],
  ['reader', 'getName', no, 'Ein Getter ohne zusätzliche Darstellung gibt einen gespeicherten Wert zurück.',
    'class User {\n  name = "Alex"\n  getName() { return this.name }\n}'],
  ['closure', 'inner', yes, 'Die Nachricht verwendet einen eingefangenen Parameter der äußeren Funktion.',
    'function make(prefix: string) {\n  return function inner() { return `${prefix}!` }\n}'],
  ['super', 'heading', yes, 'Die abgeleitete Klasse ergänzt die Überschrift der Basisklasse.',
    'class Base { title() { return "Info" } }\nclass Detail extends Base {\n  heading() { return super.title() + "!" }\n}'],
  ['shadow', 'show', no, 'Die lokale Variable im Block überschattet den Parameter. Die Rückgabe bleibt unverändert.',
    'function show(x: string) {\n  { const x = "lokal"; log(x) }\n  return x\n}'],
  ['object', 'describe', yes, 'Die Objektmethode hängt eine Einheit an.',
    'const meter = {\n  unit: "cm",\n  describe(n: number) { return `${n} ${this.unit}` }\n}'],
  ['setter', 'value', no, 'Der Setter speichert eine Eingabe.',
    'class Box {\n  raw = ""\n  set value(v: string) { this.raw = v }\n}'],
])
group('Grenzfälle', [
  ['url', 'userUrl', no, 'Arbeitshypothese: Ein technischer URL-Builder dient hier der Navigation, nicht der Anzeige.',
    'const userUrl = (id: string) => `/users/${id}`'],
  ['key', 'cacheKey', no, 'Ein Cache-Schlüssel kombiniert Werte für die interne Verwendung.',
    'const cacheKey = (tenant: string, id: number) =>\n  `${tenant}:${id}`'],
  ['identity', 'asText', open, 'Reicht die reine Umwandlung in einen String bereits aus?',
    'const asText = (n: number) => `${n}`'],
  ['opaque', 'combine', open, 'Ohne Typinformationen kann das Plus Addition oder Verkettung bedeuten.',
    'function combine(a, b) { return a + b }'],
  ['wrapped', 'label', yes, 'Die Typzusicherung ändert die Darstellung nicht.',
    'const label = (n: number) => ("Nr. " + n) as string'],
  ['side-effect', 'withCounter', yes, 'Der Zähler ist ein Seiteneffekt. Die Rückgabe ist trotzdem eine Darstellung.',
    'let calls = 0\nfunction withCounter(x: string) {\n  calls++\n  return "Wert: " + x\n}'],
  ['async', 'welcome', yes, 'Der asynchrone Rückgabewert enthält eine Begrüßung.',
    'async function welcome(name: string) {\n  return "Hallo " + name\n}'],
  ['json', 'serialize', no, 'Hier werden Daten für die Übertragung serialisiert.',
    'const serialize = (data: unknown) => JSON.stringify(data)'],
  ['unknown-method', 'transform', open, 'Der Methodenname allein verrät die Rolle nicht.',
    'const transform = (value: Token) => value.render()'],
])
