import { choices, keyFor, exportData, mergeData, reviewFields } from './reviews.js'

const el = id => document.getElementById(id)
const storageKey = 'recognizer.reviews.v1'
let reviews = {}, selected, visible, catalog, showProfile = false, timer
const review = c => reviews[keyFor(c)]
const mismatch = c => c.expected !== c.decision.verdict
const labels = { supported: 'Formatter', rejected: 'Not a formatter', undecided: 'Unsure' }
const kinds = { method: 'Method', function: 'Function', arrow: 'Arrow function', expression: 'Function expression', getter: 'Getter', setter: 'Setter' }
const filters = [
  ['All cases', () => true],
  ['Unreviewed', c => !review(c)?.vote],
  ['Reviewed', c => !!review(c)?.vote],
  ['Mismatches', mismatch],
  ['My disagreements', c => review(c)?.vote && review(c).vote !== c.decision.verdict],
  ['Suggestion vs. expected', c => c.suggestion && c.suggestion.vote !== c.expected],
  ['Unsure suggestions', c => c.suggestion?.vote === 'undecided'],
  ['With comments', c => !!review(c)?.note.trim()],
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
  el('progressLabel').textContent = done + ' / ' + catalog.length + ' reviewed'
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
      flag.title = 'The expected label differs from the result'
      b.append(flag)
    }
    const state = review(c)
    const dot = node('span', state?.vote ? '✓' : state?.note ? '✎' : '', 'dot')
    dot.title = state?.vote ? 'Reviewed' : state?.note ? 'Comment' : 'Unreviewed'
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
  el('profile').textContent = showProfile ? 'Show source' : 'Show profile'
  el('lang').textContent = showProfile ? 'Analysis · JSON' : 'TypeScript'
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
  const { vote, pending } = reviewFields(selected, state)
  const draft = selected.suggestion
  el('heading').textContent = pending ? 'Suggested review' : 'Your review'
  el('votes').classList.toggle('draft', pending)
  for (const b of el('votes').children) b.setAttribute('aria-pressed', b.value === vote)
  el('accept').hidden = !pending
  el('open').classList.toggle('primary', !pending)
  el('suggestion').hidden = !draft || !state
  if (draft) {
    el('suggestedVote').textContent = 'Suggested answer · ' + choices[draft.vote]
    el('suggestedNote').textContent = draft.note
    el('copyNote').hidden = !!state?.note
  }
  el('single').disabled = el('clear').disabled = !state
  el('status').textContent = state ? (state.vote ? 'Reviewed · saved locally' : 'Comment saved locally') : pending ? 'Draft · awaiting confirmation' : 'This browser only'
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
    node('span', (p.static ? 'Static · ' : '') + kinds[p.kind]),
    node('span', direct.length ? direct.length + (direct.length === 1 ? ' direct use of this/super' : ' direct uses of this/super') : 'No direct use of this/super'),
    node('span', params + (params === 1 ? ' parameter reference' : ' parameter references')),
  )
  if (p.receiverCaptures.length) el('facts').append(node('span', 'Nested arrow captures this'))
  el('expected').textContent = labels[c.expected]
  el('rationale').textContent = c.rationale
  el('actual').textContent = labels[c.decision.verdict]
  el('reason').textContent = p.returns.length ? c.decision.reason : 'No explicit return value'
  el('match').textContent = mismatch(c) ? 'Mismatch' : 'Match'
  el('match').classList.toggle('mismatch', mismatch(c))
  el('suggestion').open = false
  el('note').value = reviewFields(c, review(c)).note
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
    return true
  } catch {
    el('status').textContent = 'Unsaved · export to keep'
    notify('Could not save your feedback. Export it before closing this page.')
  }
}
function save(vote) {
  const note = el('note').value
  if (vote || note) reviews[keyFor(selected)] = { vote, note, updated: new Date().toISOString() }
  else delete reviews[keyFor(selected)]
  updateReview()
  return persist()
}
function filter() {
  list()
  select(visible.includes(selected) ? selected : visible[0])
}
async function start() {
  catalog = await (await fetch('/catalog.json')).json()
  try { reviews = JSON.parse(localStorage.getItem(storageKey) ?? '{}') }
  catch { notify('Could not load local reviews.') }
  for (const [text] of filters) el('filter').add(new Option(text))
  for (const [value, text] of Object.entries(choices)) {
    const b = node('button', text)
    b.value = value
    b.onclick = () => {
      const draft = selected.suggestion
      // An untouched suggested comment may contradict the answer the reviewer chose.
      if (draft && el('note').value === draft.note && value !== draft.vote && !review(selected)?.vote) el('note').value = ''
      save(value)
    }
    el('votes').append(b)
  }
  el('copyNote').onclick = () => {
    el('note').value = selected.suggestion.note
    save(review(selected)?.vote ?? null)
  }
  el('note').oninput = () => save(review(selected)?.vote ?? null)
  el('clear').onclick = () => {
    if (!confirm('Clear your answer and comment for this case?')) return
    delete reviews[keyFor(selected)]
    persist()
    select(selected)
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
  el('accept').onclick = () => {
    const current = selected
    if (!save(current.suggestion.vote)) return
    if (!el('open').disabled) el('open').click()
    else notify('Review saved. No other unreviewed cases in this view.')
  }
  el('open').onclick = () => {
    const pending = visible.filter(c => c !== selected && !review(c)?.vote)
    if (!pending.length) return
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
      notify(added + ' imported, ' + skipped + ' skipped as duplicates or incompatible versions.')
      persist()
    } catch (error) { notify('Import failed. ' + error.message) }
    e.target.value = ''
  }
  window.addEventListener('storage', event => {
    if (event.key !== storageKey) return
    reviews = JSON.parse(event.newValue ?? '{}')
    if (selected) {
      el('note').value = reviewFields(selected, review(selected)).note
      updateReview()
    } else filter()
  })
  select(catalog.find(c => c.id === location.hash.slice(1)) ?? catalog[0])
}
start().catch(e => notify('Could not load the catalog. ' + e.message))
