/**
 * dsh-web-search-qwen
 *
 * A `ctx.web` search provider backed by Alibaba Bailian Token Plan (Qwen) and its
 * Responses API built-in `web_search` tool. Every search is one Responses call:
 * the platform runs the retrieval server-side and returns `web_search_call` items
 * whose `action.sources[]` carry the URLs it actually opened.
 *
 * Registered provider id: `qwen-token-plan`.
 */

export const name = 'web-search-qwen'
export const inject = ['web']

export const PROVIDER_ID = 'qwen-token-plan'
export const DEFAULT_BASE_URL = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
export const DEFAULT_MODEL = 'deepseek-v4.1-flash'
export const DEFAULT_API_KEY_ENV = 'QWEN_TOKEN_PLAN_CN_API_KEY'
export const DEFAULT_TIMEOUT_MS = 180000

const USER_AGENT = 'dsh-web-search-qwen/0.2.2'

/**
 * The host resolves its own copy of schemastery through peer dependencies. Import
 * it dynamically so a resolution miss degrades to "no config schema" instead of
 * failing the whole plugin load.
 */
let Schema
try {
  Schema = (await import('@deepseek-ai/schemastery')).default
} catch {
  Schema = undefined
}

export const Config = Schema?.object({
  baseURL: Schema.string()
    .default(DEFAULT_BASE_URL)
    .description('Token Plan 兼容端点。中国区用 token-plan.cn-beijing；国际站用 token-plan.ap-southeast-1。'),
  model: Schema.string()
    .default(DEFAULT_MODEL)
    .description('执行联网的模型（在 Token Plan 端点上的名字）。默认 deepseek-v4.1-flash，实测单次约 10–15 秒、多轮检索；qwen3.8-max 覆盖更全但约 40–80 秒。'),
  apiKey: Schema.string()
    .default('')
    .description('字面 API 密钥（sk-sp- 开头）。留空则依次查凭据引用与环境变量；不建议写进 YAML。'),
  apiKeyEnv: Schema.string()
    .default(DEFAULT_API_KEY_ENV)
    .description('凭据引用名与环境变量名。'),
  timeoutMs: Schema.number()
    .default(DEFAULT_TIMEOUT_MS)
    .description('单次检索超时（毫秒）。'),
})

/** Resolve WebError when the host exposes it; otherwise emit a code-carrying Error. */
let WebErrorCtor
try {
  const mod = await import('@deepseek-ai/dsh-web')
  WebErrorCtor = mod?.WebError
} catch {
  WebErrorCtor = undefined
}

function providerError(message, code, cause) {
  if (typeof WebErrorCtor === 'function') {
    return new WebErrorCtor(message, code, cause === undefined ? undefined : { cause })
  }
  const error = new Error(message, cause === undefined ? undefined : { cause })
  error.name = 'WebError'
  error.code = code
  return error
}

function normalize(config) {
  const raw = config ?? {}
  const pick = (key, fallback) => {
    const get = raw?.[key]
    let value = typeof get === 'function' && 'get' in get ? get.get() : get
    if (value === undefined || value === null || value === '') return fallback
    return value
  }
  return {
    baseURL: String(pick('baseURL', DEFAULT_BASE_URL)).replace(/\/+$/, ''),
    model: String(pick('model', DEFAULT_MODEL)),
    apiKeyEnv: String(pick('apiKeyEnv', DEFAULT_API_KEY_ENV)),
    apiKey: raw?.apiKey ? String(pick('apiKey', '')) : '',
    timeoutMs: Number(pick('timeoutMs', DEFAULT_TIMEOUT_MS)),
    toolName: String(pick('toolName', 'web_search')),
  }
}

/**
 * Reach the credentials service through `ctx.get`, which is allowed for services
 * this plugin has not injected. Reading `ctx.credentials` directly throws
 * "cannot get property \"credentials\" without inject" inside a hosted call.
 */
function credentialsOf(ctx) {
  try {
    return ctx?.get?.('credentials')
  } catch {
    return undefined
  }
}

async function resolveApiKey(ctx, cfg) {
  if (cfg.apiKey.length > 0) return cfg.apiKey
  const credentials = credentialsOf(ctx)
  if (credentials !== undefined && typeof credentials.resolve === 'function') {
    try {
      const hit = await credentials.resolve(cfg.apiKeyEnv)
      const value = hit?.value ?? hit
      if (typeof value === 'string' && value.length > 0) return value
    } catch {
      /* fall through to the environment */
    }
  }
  const fromEnv = process.env?.[cfg.apiKeyEnv]
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
  throw providerError(
    `千问搜索找不到凭据 "${cfg.apiKeyEnv}"。请在 Models 页面为该提供商保存 API 密钥，或在 DSH 启动环境里导出 ${cfg.apiKeyEnv}，或在 web-search-qwen 的 config 里写一个字面 apiKey。`,
    'WEB_PROVIDER_CREDENTIAL_MISSING',
  )
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Flatten a Responses payload into the seam's { sources, content }. */
export function mapResponsesPayload(payload) {
  const output = Array.isArray(payload?.output) ? payload.output : []
  const titleByUrl = new Map()
  const texts = []
  const urls = []
  const seen = new Set()

  for (const item of output) {
    if (item?.type === 'web_search_call') {
      const sources = item?.action?.sources
      if (Array.isArray(sources)) {
        for (const source of sources) {
          const url = typeof source?.url === 'string' ? source.url : ''
          if (url.length === 0 || seen.has(url)) continue
          seen.add(url)
          urls.push(url)
          if (typeof source?.title === 'string' && source.title.length > 0) titleByUrl.set(url, source.title)
        }
      }
      continue
    }
    if (item?.type !== 'message' || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (part?.type !== 'output_text') continue
      if (typeof part.text === 'string' && part.text.length > 0) texts.push(part.text)
      const annotations = part.annotations
      if (!Array.isArray(annotations)) continue
      for (const annotation of annotations) {
        const url = typeof annotation?.url === 'string' ? annotation.url : ''
        if (url.length === 0) continue
        if (typeof annotation?.title === 'string' && annotation.title.length > 0) titleByUrl.set(url, annotation.title)
        if (!seen.has(url)) {
          seen.add(url)
          urls.push(url)
        }
      }
    }
  }

  const sources = urls.map((url) => {
    const title = titleByUrl.get(url) ?? hostOf(url)
    return { url, title }
  })

  return {
    sources,
    ...(texts.length > 0 ? { content: texts.join('\n\n').slice(0, 4000) } : {}),
    truncated: false,
  }
}

/** One Responses call with the built-in web search tool. Throws provider errors. */
export async function searchOnce({ baseURL, apiKey, model, query, toolName = 'web_search', timeoutMs = DEFAULT_TIMEOUT_MS, signal }) {
  const endpoint = `${baseURL}/responses`
  const body = {
    model,
    input: [
      {
        role: 'user',
        content: [{ type: 'input_text', text: `Perform a web search for the query: ${query}` }],
      },
    ],
    tools: [{ type: toolName }],
    stream: false,
    store: false,
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  const onAbort = () => controller.abort(signal?.reason)
  if (signal !== undefined) {
    if (signal.aborted) throw providerError('千问搜索已被取消', 'WEB_ABORTED')
    signal.addEventListener('abort', onAbort, { once: true })
  }

  let response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
  } catch (error) {
    if (signal?.aborted === true) throw providerError('千问搜索已被取消', 'WEB_ABORTED', error)
    throw providerError(
      `千问搜索请求失败：${String(error?.message ?? error)}\n\n请求端点 ${endpoint}。检查本机能否直连该域名，或在 web-search-qwen 的 config 里改 baseURL。`,
      'WEB_PROVIDER_ERROR',
      error,
    )
  } finally {
    clearTimeout(timer)
    if (signal !== undefined) signal.removeEventListener('abort', onAbort)
  }

  if (!response.ok) {
    let detail = ''
    try {
      const parsed = await response.json()
      detail = typeof parsed?.error === 'string' ? parsed.error : (parsed?.error?.message ?? parsed?.message ?? '')
    } catch {
      /* keep the bare status */
    }
    const suffix = detail.length > 0 ? `：${detail}` : ''
    throw providerError(
      `千问 Token Plan 返回 HTTP ${response.status}${suffix}\n\n请求端点 ${endpoint}。429 表示 Credits 用尽或限流，401 表示密钥无效。`,
      'WEB_PROVIDER_ERROR',
    )
  }

  let payload
  try {
    payload = await response.json()
  } catch (error) {
    throw providerError(`千问返回了无法解析的响应体：${String(error?.message ?? error)}`, 'WEB_PROVIDER_ERROR', error)
  }

  const result = mapResponsesPayload(payload)
  if (result.sources.length === 0) {
    throw providerError(
      `千问没有返回任何 web_search_call 来源，本次请求可能未触发原生联网。端点 ${endpoint}`,
      'WEB_PROVIDER_ERROR',
    )
  }
  return result
}

function description() {
  return {
    zh: '非官方：走阿里百炼 Token Plan（千问）Responses 内置联网，按 Credits 计费，单次约 10–60 秒，返回来源 URL 列表与一段综述。需自备 Token Plan（sk-sp-）密钥；chat 通道无法检索。',
    en: 'Unofficial. Alibaba Bailian Token Plan (Qwen) built-in web search over the Responses API: billed in Credits, roughly 10-60s per search, returns source URLs plus a short synthesis. Requires a Token Plan (sk-sp-) key; the chat channel cannot search.',
  }
}

export function apply(ctx, config) {
  const cfg = normalize(config)

  const ready = async () => {
    if (cfg.apiKey.length > 0) return true
    const credentials = credentialsOf(ctx)
    if (credentials !== undefined && typeof credentials.describe === 'function') {
      try {
        const info = await credentials.describe(cfg.apiKeyEnv)
        if (info?.configured === true) return true
      } catch {
        return false
      }
    }
    return typeof process.env?.[cfg.apiKeyEnv] === 'string' && process.env[cfg.apiKeyEnv].length > 0
  }

  ctx.web.registerSearchProvider({
    id: PROVIDER_ID,
    title: '千问 Token Plan 联网（非官方）',
    description: description(),
    available: () => {
      if (cfg.apiKey.length > 0) return true
      if (typeof process.env?.[cfg.apiKeyEnv] === 'string' && process.env[cfg.apiKeyEnv].length > 0) return true
      return credentialsOf(ctx) !== undefined
    },
    ready: () => ready(),
    search: async (request, signal) => {
      const apiKey = await resolveApiKey(ctx, cfg)
      return await searchOnce({
        baseURL: cfg.baseURL,
        apiKey,
        model: cfg.model,
        query: request.query,
        toolName: cfg.toolName,
        timeoutMs: cfg.timeoutMs,
        signal,
      })
    },
  })
}

