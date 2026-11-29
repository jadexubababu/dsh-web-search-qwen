const mod = await import('./index.js')
const key = process.argv[2]

const reg = []
const creds = {
  resolve: async (ref) => (ref === 'QWEN_TOKEN_PLAN_CN_API_KEY' ? { value: key, source: 'stub' } : undefined),
  describe: async (ref) => ({ configured: ref === 'QWEN_TOKEN_PLAN_CN_API_KEY', writable: true }),
}
const ctx = {
  web: { registerSearchProvider: (p) => reg.push(p) },
  get(name) {
    return name === 'credentials' ? creds : undefined
  },
}
// 复刻 Cordis 的行为：未 inject 就直接读 ctx.credentials 会抛错
Object.defineProperty(ctx, 'credentials', {
  get() {
    throw new Error('cannot get property "credentials" without inject')
  },
})

mod.apply(ctx, { model: process.argv[3] || 'qwen3.8-flash', apiKeyEnv: 'QWEN_TOKEN_PLAN_CN_API_KEY' })
const p = reg[0]
console.log('id:', p.id, '| model:', process.argv[3] || 'qwen3.8-flash', '| available:', p.available(), '| ready:', await p.ready())
const t0 = Date.now()
try {
  const r = await p.search({ query: process.argv[4] || 'GUAUSDT 币安 永续合约 项目' }, undefined)
  console.log('OK', (Date.now() - t0) + 'ms sources', r.sources.length)
  for (const s of r.sources.slice(0, 4)) console.log('  -', s.title, s.url)
} catch (e) {
  console.log('FAIL', e.name, e.code, (e.message || '').slice(0, 240))
}
