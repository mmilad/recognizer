import { choices, keyFor, exportData, mergeData } from './reviews.js'

const el = id => document.getElementById(id)
const storageKey = 'recognizer.reviews.v1'
let reviews = {}, selected, visible, catalog, showProfile = false, timer
const review = c => reviews[keyFor(c)]
const mismatch = c => c.expected !== c.decision.verdict
const labels = { supported: 'Formatter', rejected: 'Kein Formatter', undecided: 'Unklar' }
const kinds = { method: 'Methode', function: 'Funktion', arrow: 'Arrow Function', expression: 'Funktionsausdruck', getter: 'Getter', setter: 'Setter' }
const filters = [
  ['Alle Fälle', () => true],
  ['Offen', c => !review(c)?.vote],
  ['Geprüft', c => !!review(c)?.vote],
  ['Abweichungen', mismatch],
  ['Eigener Widerspruch', c => review(c)?.vote && review(c).vote !== c.decision.verdict],
  ['Mit Kommentar', c => !!review(c)?.note.trim()],
]
function notify(message) {
  el('alert').hidden = false
  el('alert').textContent = message
  clearTimeout(timer)
  timer = setTimeout(() => { el('alert').hidden = true }, 6000)
}
function node(tag, text, cls = '') {
  const part = document.createElement(tag)
  part.className = cls
  part.textContent = text
  return part
}
function name(c) {
  return (c.profile.owner ? c.profile.owner + '.' : '') + c.target
}
function list() {
  const done = catalog.filter(c => review(c)?.vote).length
  el('progressLabel').textContent = done + ' / ' + catalog.length + ' geprüft'
  el('progress').max = catalog.length
  el('progress').value = done
  el('export').disabled = !catalog.some(review)
  const query = el('search').value.toLowerCase().trim()
  const found = catalog.filter(c => [name(c), c.id, c.source, c.group, c.rationale, review(c)?.note]
    .some(field => field?.toLowerCase().includes(query)))
  filters.forEach(([text, fn], i) => {
    el('filter').options[i].textContent = text + ' (' + found.filter(fn).length + ')'
  })
  visible = found.filter(filters[el('filter').selectedIndex][1])
  el('count').textContent = visible.length
  const i = visible.indexOf(selected)
  el('position').textContent = (i < 0 ? '–' : i + 1) + ' / ' + visible.length
  el('prev').disabled = i <= 0
  el('next').disabled = i >= visible.length - 1
  el('open').disabled = !visible.some(c => c !== selected && !review(c)?.vote)
  el('list').replaceChildren()
  let group
  for (const c of visible) {
    if (group !== c.group) {
      group = c.group
      el('list').append(node('h3', group))
    }
    const b = node('button', '')
    b.append(node('span', String(catalog.indexOf(c) + 1).padStart(2, '0'), 'num'), c.target)
    if (mismatch(c)) {
      const flag = node('span', '◆', 'diff')
      flag.title = 'Erwartung und Ergebnis weichen ab'
      b.append(flag)
    }
    const state = review(c)
    const dot = node('span', state?.vote ? '✓' : state?.note ? '✎' : '', 'dot')
    dot.title = state?.vote ? 'Geprüft' : state?.note ? 'Notiz' : 'Offen'
    b.append(dot)
    if (c === selected) b.setAttribute('aria-current', 'true')
    b.onclick = () => select(c)
    el('list').append(b)
  }
}
function highlight(line, div) {
  const pattern = /(`[^`]*`|"[^"]*"|'[^']*'|\b(?:function|return|class|static|const|let|async|private|this|if|throw|extends|super|new|true|false|as|string|number|unknown|[A-Z]\w*|\d+)\b)/g
  line.split(pattern).forEach((word, i) => {
    if (i % 2 === 0) div.append(word)
    else div.append(node('span', word, /^["'`]/.test(word) ? 'str' : /^\d/.test(word) ? 'number'
      : /^(string|number|unknown|[A-Z])/.test(word) ? 'type' : 'kw'))
  })
}
function renderCode() {
  const c = selected
  const pre = el('code')
  pre.replaceChildren()
  el('profile').textContent = showProfile ? 'Quellcode anzeigen' : 'Profil anzeigen'
  el('lang').textContent = showProfile ? 'Analyse · JSON' : 'TypeScript'
  if (showProfile) {
    pre.textContent = JSON.stringify({ profile: c.profile, decision: c.decision }, null, 2)
  } else {
    let pos = 0
    const rows = node('div', '', 'codeRows')
    const { start, end } = c.profile.span
    c.source.split('\n').forEach((line, i) => {
      const active = pos < end && pos + line.length > start
      const div = node('div', '', active ? 'line focus' : 'line')
      div.append(node('span', i + 1, 'ln'))
      highlight(line, div)
      rows.append(div)
      pos += line.length + 1
    })
    pre.append(rows)
  }
  pre.scrollTo(0, 0)
}
function updateReview() {
  const state = review(selected)
  for (const b of el('votes').children) b.setAttribute('aria-pressed', b.value === state?.vote)
  el('single').disabled = el('clear').disabled = !state
  el('status').textContent = state ? (state.vote ? 'Geprüft · lokal gespeichert' : 'Notiz lokal gespeichert') : 'Nur in diesem Browser'
  list()
}
function select(c) {
  selected = c
  el('empty').hidden = !!c
  el('detail').hidden = !c
  el('title').textContent = c ? name(c) : ''
  el('group').textContent = c?.group ?? ''
  if (!c) return list()
  history.replaceState(null, '', '#' + c.id)
  const p = c.profile
  renderCode()
  const direct = p.accesses.filter(a => a.source !== 'parameter')
  const params = p.accesses.length - direct.length
  el('facts').replaceChildren(
    node('span', (p.static ? 'Statisch · ' : '') + kinds[p.kind]),
    node('span', direct.length ? direct.length + ' direkte this/super-Zugriffe' : 'Kein direkter this/super-Zugriff'),
    node('span', params + (params === 1 ? ' Parameterzugriff' : ' Parameterzugriffe')),
  )
  if (p.receiverCaptures.length) el('facts').append(node('span', 'this in Arrow Function erfasst'))
  el('expected').textContent = labels[c.expected]
  el('rationale').textContent = c.rationale
  el('actual').textContent = labels[c.decision.verdict]
  el('reason').textContent = c.decision.verdict === 'supported' ? 'Die Rückgabe setzt einen String aus Parameter- oder Instanzdaten zusammen.'
    : c.decision.verdict === 'rejected' ? 'Keine String-Komposition aus Eingabedaten in der Rückgabe erkannt.'
    : !p.returns.length ? 'Es gibt keine explizite Rückgabe.'
    : c.decision.missing.length ? 'Die Herkunft oder Form des Rückgabewerts ist nicht vollständig geklärt.'
    : 'Die Rückgaben liefern widersprüchliche Hinweise.'
  el('match').textContent = mismatch(c) ? 'Abweichung' : 'Übereinstimmung'
  el('match').classList.toggle('mismatch', mismatch(c))
  el('note').value = review(c)?.note ?? ''
  updateReview()
  const nav = el('list')
  const active = nav.querySelector('[aria-current]')
  if (active) {
    const rect = active.getBoundingClientRect(), box = nav.getBoundingClientRect()
    if (rect.top < box.top || rect.bottom > box.bottom) nav.scrollTop += rect.top - box.top - box.height / 3
  }
  const main = document.querySelector('main')
  main.scrollTop = 0
  if (main.getBoundingClientRect().top < 0) main.scrollIntoView()
}
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(reviews))
  } catch {
    el('status').textContent = 'Nur temporär · bitte exportieren'
    notify('Speichern fehlgeschlagen. Exportiere dein Feedback vor dem Schließen.')
  }
}
function save(vote) {
  const note = el('note').value
  if (vote || note) reviews[keyFor(selected)] = { vote, note, updated: new Date().toISOString() }
  else delete reviews[keyFor(selected)]
  updateReview()
  persist()
}
function filter() {
  list()
  select(visible.includes(selected) ? selected : visible[0])
}
async function start() {
  catalog = await (await fetch('/catalog.json')).json()
  try { reviews = JSON.parse(localStorage.getItem(storageKey) ?? '{}') }
  catch { notify('Lokale Bewertungen konnten nicht geladen werden.') }
  for (const [text] of filters) el('filter').add(new Option(text))
  for (const [value, text] of Object.entries(choices)) {
    const b = node('button', text)
    b.value = value
    b.onclick = () => save(value)
    el('votes').append(b)
  }
  el('note').oninput = () => save(review(selected)?.vote ?? null)
  el('clear').onclick = () => {
    if (!confirm('Bewertung und Kommentar für diesen Fall löschen?')) return
    el('note').value = ''
    save(null)
  }
  el('search').oninput = el('filter').onchange = filter
  el('reset').onclick = () => {
    el('search').value = ''
    el('filter').selectedIndex = 0
    filter()
  }
  el('profile').onclick = () => { showProfile = !showProfile; renderCode() }
  el('prev').onclick = () => select(visible[visible.indexOf(selected) - 1])
  el('next').onclick = () => select(visible[visible.indexOf(selected) + 1])
  el('open').onclick = () => {
    const pending = visible.filter(c => c !== selected && !review(c)?.vote)
    select(pending.find(c => catalog.indexOf(c) > catalog.indexOf(selected)) ?? pending[0])
  }
  el('export').onclick = () => download(catalog)
  el('single').onclick = () => download([selected])
  function download(entries) {
    const data = JSON.stringify(exportData(entries, reviews), null, 2)
    const a = node('a', '')
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
    a.download = entries.length === 1 ? 'feedback-' + selected.id + '.json' : 'recognizer-feedback.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }
  el('import').onclick = () => el('file').click()
  el('file').onchange = async e => {
    const file = e.target.files[0]
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      const { merged, added, skipped } = mergeData(catalog, reviews, data)
      reviews = merged
      filter()
      notify(added + ' importiert, ' + skipped + ' bereits vorhanden oder inkompatibel.')
      persist()
    } catch (error) { notify('Import fehlgeschlagen. ' + error.message) }
    e.target.value = ''
  }
  window.addEventListener('storage', event => {
    if (event.key !== storageKey) return
    reviews = JSON.parse(event.newValue ?? '{}')
    if (selected) {
      el('note').value = review(selected)?.note ?? ''
      updateReview()
    } else filter()
  })
  select(catalog.find(c => c.id === location.hash.slice(1)) ?? catalog[0])
}
start().catch(e => notify('Fehler beim Laden: ' + e.message))
