import assert from 'node:assert/strict'
import test from 'node:test'

import { getExternalSource } from '../js/external-source-permissions.js'
import { getExtensionsInfo } from '../js/utils.js'

test('external update sources need explicit permission and HTTP opt-in', async t => {
  const requested = []
  globalThis.chrome = {
    runtime: { id: 'self' },
    management: { getAll: callback => callback([
      { id: 'self', type: 'extension' },
      { id: 'https', type: 'extension', updateUrl: 'https://updates.example.com/feed.xml' },
      { id: 'http', type: 'extension', updateUrl: 'http://legacy.example.com/feed.xml' },
      { id: 'built-in-host', type: 'extension', updateUrl: 'https://bone06.ddns.net/other.xml' }
    ]) },
    permissions: { contains: async ({ origins }) => {
      requested.push(origins[0])
      return origins[0] === 'https://bone06.ddns.net/*'
    } }
  }
  t.after(() => delete globalThis.chrome)

  assert.equal(getExternalSource('http://legacy.example.com/feed.xml'), null)
  assert.equal(getExternalSource('http://legacy.example.com/feed.xml', true)?.pattern,
    'http://legacy.example.com/*')
  assert.equal(getExternalSource('http://127.0.0.1/feed.xml', true), null)
  assert.equal(getExternalSource('https://*.example.com/feed.xml'), null)
  assert.equal(getExternalSource('https://clients2.google.com/service/update2/crx'), null)

  const result = await getExtensionsInfo('150.0.0.0', {
    extensionsTrack: true,
    trackExternalExtensionUpdates: true
  })
  assert.deepEqual(requested, [])
  assert.deepEqual(result.extensionsInfo, [])
  assert.equal(result.extensionsUpdateSummary.total, 0)
  await getExtensionsInfo('150.0.0.0', {
    extensionsTrack: true,
    trackExternalExtensionUpdates: true,
    approvedExternalOrigins: ['https://updates.example.com']
  })
  assert.deepEqual(requested, ['https://updates.example.com/*'])
  requested.length = 0
  await getExtensionsInfo('150.0.0.0', {
    extensionsTrack: false,
    trackExternalExtensionUpdates: true,
    allowInsecureExtensionUpdates: true
  })
  assert.deepEqual(requested, [])
  await getExtensionsInfo('150.0.0.0', {
    extensionsTrack: true,
    trackExternalExtensionUpdates: true,
    approvedExternalOrigins: ['https://bone06.ddns.net']
  })
  assert.deepEqual(requested, ['https://bone06.ddns.net/*'])
  requested.length = 0
  await getExtensionsInfo('150.0.0.0', {
    extensionsTrack: true,
    trackExternalExtensionUpdates: false,
    allowInsecureExtensionUpdates: true
  })
  assert.deepEqual(requested, [])
})
