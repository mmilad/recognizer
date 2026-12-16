import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { buildCatalog } from './catalog/build.mjs'

const port = Number(process.env.PORT ?? 4173)
const catalog = JSON.stringify(buildCatalog())
const routes = new Map([['/catalog.json', ['application/json', catalog]]])
for (const [file, type] of Object.entries({
  'index.html': 'text/html', 'style.css': 'text/css',
  'app.js': 'text/javascript', 'reviews.js': 'text/javascript',
})) {
  routes.set(file === 'index.html' ? '/' : '/' + file, [type, readFileSync(new URL('./web/' + file, import.meta.url))])
}
createServer((req, res) => {
  const route = routes.get(req.url)
  if (req.method !== 'GET' || !route) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': route[0] + '; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    'X-Content-Type-Options': 'nosniff',
  })
  res.end(route[1])
}).listen(port, '127.0.0.1', () => console.log('Recognizer  http://127.0.0.1:' + port))
