/// <reference types="bun" />
import { afterAll, afterEach, expect, spyOn, test } from 'bun:test'
import { download, downloadBytes } from './download'

const { signal } = new AbortController()
const offline = new TypeError('Failed to fetch')
const fetching = spyOn(globalThis, 'fetch')
afterEach(() => fetching.mockReset())
afterAll(() => fetching.mockRestore())
/** How each request asked for the browser's cache. */
const caches = () => fetching.mock.calls.map(([, init]) => init?.cache)

test('without a connection, takes the copy the browser keeps however old it is', async () => {
  fetching.mockRejectedValueOnce(offline).mockResolvedValueOnce(new Response('kept'))
  expect(await (await download('https://x.test/m.onnx', { signal })).text()).toBe('kept')
  expect(caches()).toEqual([undefined, 'force-cache'])
})

test('without a connection nor a copy, fails with what the browser says', async () => {
  fetching.mockRejectedValue(offline)
  await expect(download('https://x.test/m.onnx', { signal })).rejects.toMatchObject({
    code: 'download-failed',
    message: 'cannot fetch https://x.test/m.onnx: Failed to fetch',
    cause: offline,
  })
})

test('what the server refuses is not looked for in the cache', async () => {
  fetching.mockResolvedValue(new Response('', { status: 404 }))
  await expect(download('https://x.test/m.onnx', { signal })).rejects.toMatchObject({
    code: 'download-refused',
    message: 'cannot fetch https://x.test/m.onnx: HTTP 404',
  })
  expect(caches()).toEqual([undefined])
})

test('a download that was stopped is not started again', async () => {
  const stop = new AbortController()
  fetching.mockImplementation((async () => {
    stop.abort()
    throw stop.signal.reason
  }) as unknown as typeof fetch)
  await expect(download('https://x.test/m.onnx', { signal: stop.signal })).rejects.toThrow()
  expect(caches()).toEqual([undefined])
})

test('one that was stopped while looking in the cache is stopped, not failed', async () => {
  const stop = new AbortController()
  fetching.mockRejectedValueOnce(offline).mockImplementationOnce((async () => {
    stop.abort()
    throw stop.signal.reason
  }) as unknown as typeof fetch)
  await expect(download('https://x.test/m.onnx', { signal: stop.signal })).rejects.toMatchObject({
    name: 'AbortError',
  })
})

test('a connection lost half way is a failed download', async () => {
  const half = new ReadableStream({ start: (c) => c.error(new TypeError('connection lost')) })
  fetching.mockResolvedValue(new Response(half))
  await expect(downloadBytes('https://x.test/m.onnx', signal)).rejects.toMatchObject({
    code: 'download-failed',
    message: 'cannot fetch https://x.test/m.onnx: connection lost',
  })
})

test('a web page in place of a file is an error that names the file', async () => {
  const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })
  fetching.mockImplementation((async () => page()) as unknown as typeof fetch)
  await expect(download('https://x.test/worker.js.txt', { signal })).rejects.toThrow(
    'cannot fetch https://x.test/worker.js.txt: the server answered with a web page',
  )
})
