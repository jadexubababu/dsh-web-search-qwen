import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mapResponsesPayload } from '../index.js'

function payload(...output) {
  return { output }
}

test('collects sources from web_search_call and dedupes by URL', () => {
  const result = mapResponsesPayload(
    payload(
      {
        type: 'web_search_call',
        action: {
          sources: [
            { type: 'url', url: 'https://www.binance.com/en/futures/BTCUSDT' },
            { type: 'url', url: 'https://www.coinglass.com/tv/zh/Binance_BTCUSDT' },
            { type: 'url', url: 'https://www.binance.com/en/futures/BTCUSDT' },
          ],
        },
      },
      { type: 'message', content: [{ type: 'output_text', text: '汇总正文', annotations: [] }] },
    ),
  )

  assert.equal(result.sources.length, 2)
  assert.equal(result.sources[0].url, 'https://www.binance.com/en/futures/BTCUSDT')
  assert.equal(result.sources[0].title, 'binance.com')
  assert.equal(result.content, '汇总正文')
  assert.equal(result.truncated, false)
})

test('prefers annotation titles and adds annotated URLs', () => {
  const result = mapResponsesPayload(
    payload({
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: '正文',
          annotations: [
            { type: 'url_citation', url: 'https://example.com/a', title: 'Example A' },
            { type: 'url_citation', url: 'https://example.org/b', title: 'Example B' },
          ],
        },
      ],
    }),
  )

  assert.deepEqual(result.sources, [
    { url: 'https://example.com/a', title: 'Example A' },
    { url: 'https://example.org/b', title: 'Example B' },
  ])
})

test('returns no sources for a payload without search output', () => {
  const result = mapResponsesPayload(payload({ type: 'reasoning', summary: [] }))
  assert.deepEqual(result.sources, [])
  assert.equal('content' in result, false)
})

test('truncates the synthesis to 4000 characters', () => {
  const long = 'x'.repeat(5000)
  const result = mapResponsesPayload(
    payload({ type: 'message', content: [{ type: 'output_text', text: long, annotations: [] }] }),
  )
  assert.equal(result.content.length, 4000)
})

test('joins multiple message parts with a blank line', () => {
  const result = mapResponsesPayload(
    payload({
      type: 'message',
      content: [
        { type: 'output_text', text: '第一段', annotations: [] },
        { type: 'output_text', text: '第二段', annotations: [] },
      ],
    }),
  )
  assert.equal(result.content, '第一段\n\n第二段')
})
