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
      { id: 'http', type: 'extension', updateUrl: 'http://legacy.example.com/feed.xml' }
    ]) },
    permissions: { contains: async ({ origins }) => {
      requested.push(origins[0])
      return false
    } }
  }
  t.after(() => delete globalThis.chrome)

  assert.equal(getExternalSource('http://legacy.example.com/feed.xml'), null)
  assert.equal(getExternalSource('http://legacy.example.com/feed.xml', true)?.pattern,
    'http://legacy.example.com/*')
  assert.equal(getExternalSource('http://127.0.0.1/feed.xml', true), null)
  assert.equal(getExternalSource('https://clients2.google.com/service/update2/crx'), null)

  const result = await getExtensionsInfo('150.0.0.0', {
    trackExternalExtensionUpdates: true
  })
  assert.deepEqual(requested, ['https://updates.example.com/*'])
  assert.deepEqual(result.extensionsInfo, [])
  assert.equal(result.extensionsUpdateSummary.total, 0)
})
