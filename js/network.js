export const DEFAULT_REQUEST_TIMEOUT_MS = 15000
export const DEFAULT_RETRY_DELAY_MS = 2000
export const MAX_REMOTE_RESPONSE_BYTES = 1024 * 1024

export class RequestTimeoutError extends Error {
  constructor (label, timeoutMs) {
    super(`${label} timed out after ${timeoutMs} ms`)
    this.name = 'RequestTimeoutError'
  }
}

export const isTransientNetworkError = error =>
  error instanceof RequestTimeoutError || error instanceof TypeError

const wait = delayMs => new Promise(resolve => setTimeout(resolve, delayMs))

export const retryTransientRequest = async (
  request,
  {
    delayMs = DEFAULT_RETRY_DELAY_MS,
    retries = 1,
    shouldRetry = isTransientNetworkError,
    waitForRetry = wait
  } = {}
) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request()
    } catch (error) {
      if (attempt >= retries || !shouldRetry(error)) throw error
      await waitForRetry(delayMs)
    }
  }
}

const readResponseText = async (response, label, maxResponseBytes) => {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxResponseBytes) {
    throw new Error(
      `${label} response exceeds ${maxResponseBytes} bytes`
    )
  }

  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxResponseBytes) {
      throw new Error(`${label} response exceeds ${maxResponseBytes} bytes`)
    }
    return new TextDecoder().decode(buffer)
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let byteLength = 0
  let text = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      return text + decoder.decode()
    }
    byteLength += value.byteLength
    if (byteLength > maxResponseBytes) {
      await reader.cancel().catch(() => {})
      throw new Error(`${label} response exceeds ${maxResponseBytes} bytes`)
    }
    text += decoder.decode(value, { stream: true })
  }
}

export const fetchTextResponse = async (
  input,
  init = {},
  {
    allowNotModified = false,
    label = 'Request',
    maxResponseBytes = MAX_REMOTE_RESPONSE_BYTES,
    redirect = 'follow',
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
  } = {}
) => {
  const controller = new AbortController()
  const timeoutError = new RequestTimeoutError(label, timeoutMs)
  const timeout = setTimeout(() => controller.abort(timeoutError), timeoutMs)

  try {
    const response = await fetch(input, {
      ...init,
      redirect,
      signal: controller.signal
    })
    if (allowNotModified && response.status === 304) {
      return {
        etag: response.headers.get('etag'),
        notModified: true,
        status: response.status,
        text: null
      }
    }
    if (!response.ok) {
      throw new Error(`${label} failed (${response.status})`)
    }
    return {
      etag: response.headers.get('etag'),
      notModified: false,
      status: response.status,
      text: await readResponseText(response, label, maxResponseBytes)
    }
  } catch (error) {
    if (controller.signal.aborted) {
      throw timeoutError
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export const fetchText = async (input, init, options) =>
  (await fetchTextResponse(input, init, options)).text
