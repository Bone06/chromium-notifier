import assert from 'node:assert/strict'
import test from 'node:test'

const createEvent = () => {
  const listeners = []
  return {
    addListener: listener => listeners.push(listener),
    listeners
  }
}

const createBuildFeed = version => ({
  builds: [{
    architecture: 'x64',
    capabilities: {
      official: true,
      proprietaryCodecs: true,
      sync: true,
      widevine: true
    },
    channel: 'stable',
    downloads: [{
      label: 'Archive',
      name: 'chrome.7z',
      size: 123,
      url: `https://github.com/Hibbiki/chromium-win64/releases/download/v${version}-r1/chrome.7z`
    }],
    id: 'hibbiki-win64',
    platform: 'win64',
    publishedAt: '2026-07-17T12:00:00.000Z',
    releaseUrl: `https://github.com/Hibbiki/chromium-win64/releases/tag/v${version}-r1`,
    revision: '1',
    sourceId: 'hibbiki',
    tag: 'stable-codecs-sync',
    version
  }],
  generatedAt: new Date().toISOString(),
  schemaVersion: 1,
  sources: [{
    checkedAt: '2026-07-17T12:00:00.000Z',
    error: null,
    id: 'hibbiki',
    lastSuccessAt: '2026-07-17T12:00:00.000Z',
    name: 'Hibbiki/chromium-win64',
    repository: 'https://github.com/Hibbiki/chromium-win64/',
    stale: false
  }]
})

test('background registers listeners, deduplicates checks and isolates extension failures', async t => {
  const originalDebug = console.debug
  const originalError = console.error
  const originalWarn = console.warn
  const originalFetch = globalThis.fetch
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'navigator'
  )
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  const events = {
    alarm: createEvent(),
    installed: createEvent(),
    message: createEvent(),
    permissionsRemoved: createEvent(),
    startup: createEvent(),
    storage: createEvent()
  }
  const actionCalls = []
  const alarmCreations = []
  const clearedAlarms = []
  const loggedErrors = []
  const storageWrites = []
  let extensions = []
  let fetchCalls = 0
  let fetchImplementation
  const store = {
    arch: 'win64',
    extensionsTrack: true,
    schemaVersion: 1,
    tag: 'stable-codecs-sync'
  }

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      userAgent: 'Chromium/150.0.0.0',
      userAgentData: {
        brands: [{ brand: 'Chromium', version: '150' }],
        getHighEntropyValues: async () => ({
          fullVersionList: [{
            brand: 'Chromium',
            version: '150.0.0.0'
          }]
        })
      }
    }
  })
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    value: {
      subtle: {
        importKey: async () => ({}),
        verify: async () => true
      }
    }
  })
  console.debug = () => {}
  console.error = (...args) => loggedErrors.push(args)
  console.warn = () => {}
  globalThis.fetch = (...args) => {
    fetchCalls += 1
    return fetchImplementation(...args)
  }
  globalThis.chrome = {
    permissions: {
      contains: async ({ origins }) => origins[0] === 'https://example.com/*',
      onRemoved: events.permissionsRemoved
    },
    action: {
      setBadgeBackgroundColor: value => actionCalls.push(['color', value]),
      setBadgeText: value => actionCalls.push(['text', value]),
      setTitle: value => actionCalls.push(['title', value])
    },
    alarms: {
      clear: async name => { clearedAlarms.push(name) },
      create: async (name, info) => { alarmCreations.push({ name, info }) },
      get: async () => null,
      onAlarm: events.alarm
    },
    management: {
      get: (id, callback) => callback({ id, type: 'extension', version: '4.0.0' }),
      getAll: callback => callback(extensions)
    },
    runtime: {
      getPlatformInfo: callback => callback({ arch: 'x86-64', os: 'win' }),
      id: 'self',
      onInstalled: events.installed,
      onMessage: events.message,
      onStartup: events.startup
    },
    storage: {
      local: {
        get: callback => callback({ ...store }),
        set: async state => {
          Object.assign(store, state)
          storageWrites.push(state)
        }
      },
      onChanged: events.storage
    }
  }
  t.after(() => {
    delete globalThis.chrome
    console.debug = originalDebug
    console.error = originalError
    console.warn = originalWarn
    globalThis.fetch = originalFetch
    if (cryptoDescriptor) {
      Object.defineProperty(globalThis, 'crypto', cryptoDescriptor)
    } else {
      delete globalThis.crypto
    }
    if (navigatorDescriptor) {
      Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
    } else {
      delete globalThis.navigator
    }
  })

  await import('../js/background.js')
  assert.equal(events.alarm.listeners.length, 1)
  assert.equal(events.message.listeners.length, 1)
  assert.equal(events.startup.listeners.length, 1)
  assert.equal(events.storage.listeners.length, 1)

  const pendingFetches = []
  extensions = [{ id: 'external', type: 'extension', updateUrl: 'https://example.com/updates' }]
  fetchImplementation = url => new Promise(resolve => {
    pendingFetches.push({ resolve, url: String(url) })
  })
  events.alarm.listeners[0]({ name: 'main' })
  const manualResponse = new Promise(resolve => {
    assert.equal(
      events.message.listeners[0]({ type: 'check-now' }, {}, resolve),
      true
    )
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fetchCalls, 1)
  assert.equal(
    pendingFetches[0].url,
    'https://bone06.ddns.net/chromium/versions.json'
  )
  // Tracking is enabled while the first feed is still in flight.
  store.notifySnapshotRevisions = true
  const firstFeed = createBuildFeed('150.0.0.1')
  firstFeed.builds[0].channel = 'snapshot'
  pendingFetches[0].resolve(new Response(
    JSON.stringify(firstFeed),
    { headers: { etag: '"feed-1"' } }
  ))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(fetchCalls, 2)
  assert.equal(
    pendingFetches[1].url,
    'https://bone06.ddns.net/chromium/versions.json.sig'
  )
  pendingFetches[1].resolve(new Response(JSON.stringify({
    algorithm: 'ECDSA-P256-SHA256', keyId: 'feed-2026-02',
    schemaVersion: 1, signature: 'A'.repeat(86)
  })))
  assert.deepEqual(await manualResponse, { ok: true })
  assert.equal(fetchCalls, 2)
  assert.deepEqual(store.extensionsErrors, [])
  assert.equal(store.versions.win64[0].version, '150.0.0.1')
  assert.equal(store.buildFeedEtag, '"feed-1"')
  assert.equal(store.buildFeedKeyId, 'feed-2026-02')
  assert.deepEqual(store.snapshotRevisionsSeen, { 'hibbiki-win64': '1' })
  assert.deepEqual(storageWrites.find(write => write.versions)?.snapshotRevisionsSeen, {
    'hibbiki-win64': '1'
  })

  extensions = [...extensions, {
    id: 'broken',
    type: 'extension',
    updateUrl: 'file:///invalid-update.xml'
  }]
  store.trackExternalExtensionUpdates = true
  store.approvedExternalOrigins = ['https://example.com']
  const secondFeed = createBuildFeed('150.0.0.2')
  Object.assign(secondFeed.builds[0], { channel: 'snapshot', revision: '2' })
  let externalRequests = 0
  fetchImplementation = async url => {
    if (new URL(url).hostname === 'example.com') {
      externalRequests += 1
      return new Response(
        '<gupdate><app appid="external"><updatecheck status="ok" version="2.0" codebase="https://example.com/extension.crx" /></app></gupdate>'
      )
    }
    if (String(url).endsWith('.sig')) {
      return new Response(JSON.stringify({
        algorithm: 'ECDSA-P256-SHA256', keyId: 'feed-2026-02',
        schemaVersion: 1, signature: 'A'.repeat(86)
      }))
    }
    return new Response(JSON.stringify(secondFeed), { headers: { etag: '"feed-2"' } })
  }
  const isolatedResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await isolatedResponse, { ok: true })
  assert.equal(externalRequests, 1)
  assert.equal(store.extensionsInfo.find(info => info.id === 'external')?.version, '2.0')
  assert.equal(store.versions.win64[0].version, '150.0.0.2')
  assert.equal(store.buildFeedEtag, '"feed-2"')
  assert.equal(store.buildFeedKeyId, 'feed-2026-02')
  assert.equal(store.extensionsGeneralError, null)
  assert.deepEqual(store.snapshotRevisionsSeen, { 'hibbiki-win64': '1' })
  assert.deepEqual(store.extensionsErrors, [])
  await events.permissionsRemoved.listeners[0]({ origins: ['https://example.com/*'] })
  assert.deepEqual(store.approvedExternalOrigins, [])
  assert.equal(store.extensionsInfo.some(info => info.id === 'external'), false)

  extensions = []
  const fetchesBeforeNotModified = fetchCalls
  let conditionalHeader
  fetchImplementation = async (_url, init) => {
    conditionalHeader = new Headers(init.headers).get('if-none-match')
    return new Response(null, { status: 304 })
  }
  const notModifiedResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await notModifiedResponse, { ok: true })
  assert.equal(fetchCalls, fetchesBeforeNotModified + 1)
  assert.equal(conditionalHeader, '"feed-2"')
  assert.equal(store.versions.win64[0].version, '150.0.0.2')
  assert.equal(store.buildFeedKeyId, 'feed-2026-02')
  assert.equal(store.woolyssError, null)
  assert.equal(store.snapshotRevisionsSeen['hibbiki-win64'], '1')

  const lastSuccessfulCheck = store.lastSuccessAt
  store.buildFeedKeyId = 'retired-key'
  const retiredResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  await retiredResponse
  assert.equal(conditionalHeader, null)
  assert.match(store.woolyssError, /currently trusted cache/)
  assert.equal(store.lastSuccessAt, lastSuccessfulCheck)
  store.buildFeedKeyId = 'feed-2026-02'
  store.buildFeedGeneratedAt = new Date(Date.now() - 4 * 3600000).toISOString()
  await new Promise(resolve => events.message.listeners[0]({ type: 'check-now' }, {}, resolve))
  assert.equal(conditionalHeader, null)
  assert.match(store.woolyssError, /currently trusted cache/)

  delete store.buildFeedKeyId
  let upgradedConditionalHeader
  fetchImplementation = async (url, init) => {
    if (String(url).endsWith('.sig')) {
      return new Response(JSON.stringify({
        algorithm: 'ECDSA-P256-SHA256', keyId: 'feed-2026-02',
        schemaVersion: 1, signature: 'A'.repeat(86)
      }))
    }
    upgradedConditionalHeader = new Headers(init.headers).get('if-none-match')
    return new Response(JSON.stringify(createBuildFeed('150.0.0.3')), {
      headers: { etag: '"feed-3"' }
    })
  }
  const upgradedResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await upgradedResponse, { ok: true })
  assert.equal(upgradedConditionalHeader, null)
  assert.equal(store.buildFeedKeyId, 'feed-2026-02')

  const acceptedGeneration = store.buildFeedGeneratedAt
  for (const offset of [-4 * 3600000, 6 * 60000]) {
    fetchImplementation = async url => String(url).endsWith('.sig')
      ? new Response(JSON.stringify({ algorithm: 'ECDSA-P256-SHA256', keyId: 'feed-2026-02', schemaVersion: 1, signature: 'A'.repeat(86) }))
      : new Response(JSON.stringify({ ...createBuildFeed('999.0.0.0'), generatedAt: new Date(Date.now() + offset).toISOString() }))
    await new Promise(resolve => events.message.listeners[0]({ type: 'check-now' }, {}, resolve))
    assert.match(store.woolyssError, /stale|future/)
    assert.equal(store.buildFeedGeneratedAt, acceptedGeneration)
    assert.equal(store.versions.win64[0].version, '150.0.0.3')
  }

  const cachedVersion = store.versions.win64[0].version
  const errorsBeforeTransientFailure = loggedErrors.length
  fetchImplementation = async () => { throw new TypeError('Failed to fetch') }
  const failedResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await failedResponse, { ok: true })
  assert.equal(store.woolyssError, 'Failed to fetch')
  assert.equal(store.versions.win64[0].version, cachedVersion)
  assert.equal(loggedErrors.length, errorsBeforeTransientFailure)
  assert.deepEqual(
    alarmCreations.filter(({ name }) => name === 'feed-recovery'),
    [{ name: 'feed-recovery', info: { delayInMinutes: 1 } }]
  )

  const errorsAfterFetchFailure = loggedErrors.length
  await events.storage.listeners[0]({}, 'local')
  assert.equal(loggedErrors.length, errorsAfterFetchFailure)

  const recoveriesBeforeFailedRecovery = alarmCreations.length
  events.alarm.listeners[0]({ name: 'feed-recovery' })
  const failedRecoveryResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await failedRecoveryResponse, { ok: true })
  assert.equal(alarmCreations.length, recoveriesBeforeFailedRecovery)

  fetchImplementation = async () => new Response(null, { status: 304 })
  const recoveredResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await recoveredResponse, { ok: true })
  assert.equal(store.woolyssError, null)
  assert.ok(clearedAlarms.includes('feed-recovery'))

  const recoveryCount = alarmCreations.filter(
    ({ name }) => name === 'feed-recovery'
  ).length
  fetchImplementation = async () => new Response('', { status: 503 })
  const serverErrorResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await serverErrorResponse, { ok: true })
  assert.match(store.woolyssError, /Chromatic Feed failed \(503\)/)
  assert.equal(
    alarmCreations.filter(({ name }) => name === 'feed-recovery').length,
    recoveryCount
  )

  globalThis.navigator.onLine = false
  const offlineResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await offlineResponse, { ok: true })
  assert.equal(store.woolyssError, 'Browser is offline')
  const recoveriesBeforeOfflineRecovery = alarmCreations.length
  events.alarm.listeners[0]({ name: 'feed-recovery' })
  const offlineRecoveryResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await offlineRecoveryResponse, { ok: true })
  assert.equal(alarmCreations.length, recoveriesBeforeOfflineRecovery)
  globalThis.navigator.onLine = true
  fetchImplementation = async () => new Response(null, { status: 304 })
  const backOnlineResponse = new Promise(resolve => {
    events.message.listeners[0]({ type: 'check-now' }, {}, resolve)
  })
  assert.deepEqual(await backOnlineResponse, { ok: true })
  assert.equal(store.woolyssError, null)

  await events.storage.listeners[0]({}, 'local')
  assert.ok(actionCalls.some(([type]) => type === 'text'))
  assert.ok(storageWrites.length >= 2)

  const errorsBeforeWorkerStop = loggedErrors.length
  globalThis.chrome.action.setBadgeText = async () => { throw new Error('No SW') }
  await events.storage.listeners[0]({}, 'local')
  assert.equal(loggedErrors.length, errorsBeforeWorkerStop)

  globalThis.chrome.action.setBadgeText = async () => {
    throw new Error('Badge API failed')
  }
  await events.storage.listeners[0]({}, 'local')
  assert.match(loggedErrors.at(-1)[0], /Badge update failed/)
  assert.match(loggedErrors.at(-1)[1].message, /Badge API failed/)
})

test('background handles a stopped worker during alarm setup without hiding other errors', async t => {
  const originalChrome = globalThis.chrome
  const originalError = console.error
  const errors = []
  console.error = (...args) => errors.push(args)
  t.after(() => {
    console.error = originalError
    if (originalChrome === undefined) delete globalThis.chrome
    else globalThis.chrome = originalChrome
  })

  for (const [message, expectedErrors] of [
    ['No SW', 0],
    ['Alarm API failed', 1]
  ]) {
    globalThis.chrome = {
      alarms: {
        get: async () => { throw new Error(message) },
        onAlarm: createEvent()
      },
      runtime: {
        onInstalled: createEvent(),
        onMessage: createEvent(),
        onStartup: createEvent()
      },
      storage: { onChanged: createEvent() }
    }
    await import(`../js/background.js?alarm-error=${encodeURIComponent(message)}`)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(errors.length, expectedErrors)
  }
  assert.match(errors[0][0], /Alarm setup failed/)
  assert.match(errors[0][1].message, /Alarm API failed/)
})
