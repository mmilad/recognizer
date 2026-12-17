import { choices, keyFor, exportData, mergeData, answers, savedVotes, complete, record } from './reviews.js'

const el = id => document.getElementById(id)
const storageKey = 'recognizer.reviews.v1'
let reviews = {}, selected, visible, catalog, showProfile = false, timer
const review = c => reviews[keyFor(c)]
const title = role => role[0].toUpperCase() + role.slice(1)
const done = c => complete(c,review(c))
const focused = c => c.decisions.filter(d => !el('role').value || el('role').value === d.role)
const opposite = (c,d) => d.verdict !== 'undecided' && c.proposed[d.role] !== 'undecided' &&
  c.proposed[d.role] !== d.verdict
const mismatch = c => focused(c).some(d => c.proposed[d.role] !== d.verdict)
const filters = [
  ['All cases', () => true],
  ['Unfinished', c => !done(c)],
  ['Partial reviews', c => !!review(c) && !done(c)],
  ['Reviewed', done],
  ['Rule vs. suggestion', mismatch],
  ['Opposite answers', c => focused(c).some(d => opposite(c,d))],
  ['Rule says yes', c => focused(c).some(d => d.verdict === 'supported')],
  ['Rule unsure', c => focused(c).some(d => d.verdict === 'undecided')],
  ['My disagreements', c => focused(c).some(d => {
    const vote = savedVotes(review(c))[d.role]
    return vote && vote !== d.verdict
  })],
  ['With notes', c => !!review(c)?.note.trim()],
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
  const total = catalog.filter(done).length
  el('progressLabel').textContent = total + ' / ' + catalog.length + ' reviewed'
  el('progress').max = catalog.length
  el('progress').value = total
  el('export').disabled = !catalog.some(review)
  const query = el('search').value.toLowerCase().trim()
  const relevant = c => !el('role').value || focused(c).some(d =>
    d.verdict !== 'rejected' || c.proposed[d.role] !== 'rejected' ||
    ['supported','undecided'].includes(savedVotes(review(c))[d.role]))
  const found = catalog.filter(c => relevant(c) && [name(c), c.id, c.source, c.group, c.rationale, review(c)?.note]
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
  el('open').disabled = !visible.some(c => c !== selected && !done(c))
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
      flag.title = 'A rule differs from the suggested review'
      b.append(flag)
    }
    const state = review(c)
    const dot = node('span', done(c) ? '✓' : state ? '✎' : '', 'dot')
    dot.title = done(c) ? 'Reviewed' : state ? 'Partial review' : 'Unreviewed'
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
    pre.textContent = JSON.stringify({ profile: c.profile, decisions: c.decisions }, null, 2)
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
let activeRole = 'formatter'
function evidence(role) {
  activeRole = role
  const d = selected.decisions.find(x => x.role === role)
  for (const b of el('votes').querySelectorAll('.roleName')) b.setAttribute('aria-pressed', b.dataset.role === role)
  el('rule').textContent = title(role) + ' · ' + choices[d.verdict]
  el('reason').textContent = d.reason + ' · Suggested answer: ' + choices[selected.proposed[role]]
  const excerpts = [...d.evidence,...d.counterevidence].map(s => node('code',selected.source.slice(s.start,s.end)))
  el('snippets').replaceChildren(...excerpts)
}
function updateReview() {
  const state = review(selected)
  const votes = savedVotes(state)
  const values = answers(selected,state)
  el('votes').replaceChildren()
  for (const d of selected.decisions) {
    const role = d.role
    const row = node('div','','roleRow')
    const label = node('button',title(role),'roleName')
    label.dataset.role = role
    label.title = d.reason
    label.onclick = () => evidence(role)
    const result = node('span',choices[d.verdict],'result ' + d.verdict)
    if (opposite(selected,d)) {
      result.classList.add('conflict')
      result.title = 'Opposite suggestion · ' + d.reason
    } else result.title = d.reason
    const buttons = node('div','','switch')
    buttons.setAttribute('role','group')
    buttons.setAttribute('aria-label',title(role))
    for (const [value,text] of Object.entries(choices)) {
      const button = node('button',text)
      button.setAttribute('aria-pressed',value === values[role])
      button.classList.toggle('draft',!votes[role])
      button.onclick = () => {
        save(record(selected,review(selected),role,value,el('note').value))
        evidence(role)
        el('votes').querySelector('[data-role="'+role+'"]').closest('.roleRow').querySelector('.switch [aria-pressed=true]').focus({preventScroll:true})
      }
      buttons.append(button)
    }
    row.append(label,result,buttons)
    el('votes').append(row)
  }
  evidence(activeRole)
  const count = Object.keys(votes).length
  el('status').textContent = count + ' / ' + selected.decisions.length + ' saved'
  el('single').disabled = el('clear').disabled = !state
  el('accept').hidden = done(selected)
  el('open').textContent = done(selected) ? 'Next unfinished →' : 'Skip'
  el('message').textContent = state ? 'Saved in this browser.' : 'Suggestions stay out of exports until you confirm them.'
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
  const p = c.profile, b = p.behavior
  renderCode()
  const direct = p.accesses.filter(a => a.source !== 'parameter')
  const facts = [
    [p.static && 'Static',p.classField && 'Field',b.async && 'Async',title(p.kind)].filter(Boolean).join(' · '),
    direct.length ? 'Receiver used' : 'No direct receiver use',
    p.receiverCaptures.length ? 'Receiver captured' : '',
    (p.accesses.length-direct.length) + ' parameter refs',
    b.calls.length + ' calls', b.writes.length + ' writes', b.throws.length + ' throws',
  ]
  el('facts').replaceChildren(...facts.filter(Boolean).map(t => node('span', t)))
  el('rationale').textContent = c.suggestion.note + (c.origin ? ' Source: ' + c.origin : '')
  const events = p.accesses.map(a => a.action + ' · ' + a.path)
  for (const kind of ['calls','writes','throws','branches','awaits']) {
    for (const item of b[kind]) {
      const s = item.span ?? item
      events.push(kind + ' · ' + c.source.slice(s.start,s.end))
    }
  }
  el('events').replaceChildren(...(events.length ? events : ['No tracked operations']).map(text => node('code',text)))
  el('note').value = review(c)?.note ?? ''
  activeRole = el('role').value || c.decisions.find(d => opposite(c,d))?.role ||
    c.decisions.find(d => d.verdict !== c.proposed[d.role])?.role ||
    c.decisions.find(d => d.verdict === 'supported')?.role || 'formatter'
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
function save(state) {
  if (state) reviews[keyFor(selected)] = state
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
  for (const {role} of catalog[0].decisions) el('role').add(new Option(title(role),role))
  el('role').onchange = filter
  el('note').oninput = () => {
    const prior = review(selected)
    const note = el('note').value
    save(note || Object.keys(savedVotes(prior)).length ? {
      vote: null, ...prior, note, updated:new Date().toISOString(),
    } : null)
  }
  el('clear').onclick = () => {
    if (!confirm('Clear all your answers and notes for this case?')) return
    el('note').value = ''
    save(null)
  }
  el('search').oninput = el('filter').onchange = filter
  el('reset').onclick = () => {
    el('search').value = ''
    el('filter').selectedIndex = el('role').selectedIndex = 0
    filter()
  }
  el('profile').onclick = () => { showProfile = !showProfile; renderCode() }
  el('prev').onclick = () => select(visible[visible.indexOf(selected) - 1])
  el('next').onclick = () => select(visible[visible.indexOf(selected) + 1])
  el('accept').onclick = () => {
    if (!save(record(selected,review(selected),null,null,el('note').value))) return
    if (!el('open').disabled) el('open').click()
    else notify('Review saved. No other unreviewed cases in this view.')
  }
  el('open').onclick = () => {
    const pending = visible.filter(c => c !== selected && !done(c))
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
      el('note').value = review(selected)?.note ?? ''
      updateReview()
    } else filter()
  })
  select(catalog.find(c => c.id === location.hash.slice(1)) ?? catalog[0])
}
start().catch(e => notify('Could not load the catalog. ' + e.message))
