import {
  createExtensionUpdateBatches,
  createExtensionUpdateUrl,
  CURRENT_SCHEMA_VERSION,
  extractChromiumVersion,
  filterRelevantExtensions,
  getChromiumVersionFromUserAgentData,
  getSafeExtensionUpdateUrl,
  isStoreUpdateEndpoint,
  mapPlatformToArch,
  migrateStoredConfig,
  parseUpdateManifest
} from './core.js'
import { canTrackExternalSources, canTrackInsecureSources, getExternalSource, hasExternalSourcePermission } from './external-source-permissions.js'

import { DEFAULT_REQUEST_TIMEOUT_MS, MAX_REMOTE_RESPONSE_BYTES, fetchText } from './network.js'

const addIfNew = (arr = [], item) =>
  item === undefined ? arr : [...new Set([...arr]).add(item)]

export {
  DEFAULT_REQUEST_TIMEOUT_MS,
  DEFAULT_RETRY_DELAY_MS,
  MAX_REMOTE_RESPONSE_BYTES,
  RequestTimeoutError,
  isTransientNetworkError,
  retryTransientRequest,
  fetchTextResponse,
  fetchText
} from './network.js'

export const getSelf = () =>
  new Promise(resolve => chrome.management.get(chrome.runtime.id, resolve))

export const getInstalledExtensions = () =>
  new Promise(resolve =>
    chrome.management.getAll(extensions =>
      resolve(filterRelevantExtensions(extensions, chrome.runtime.id))
    )
  )

export const fetchExtensionInfo = async (
  updateUrl,
  ids,
  prodversion,
  requestOptions = {}
) => {
  const { allowPrivateNetwork = false, ...fetchOptions } = requestOptions
  const url = createExtensionUpdateUrl(updateUrl, ids, prodversion, {
    allowPrivateNetwork
  })
  const apps = parseUpdateManifest(await fetchText(url, {}, {
    label: 'Extension update request',
    ...fetchOptions,
    redirect: 'error'
  }))
  const requestedIds = new Set(ids)

  return apps
    .filter(({ app }) => requestedIds.has(app.appid))
    .map(({ app, updatecheck }) => {
      if (updatecheck?.codebase && !getSafeExtensionUpdateUrl(
        updatecheck.codebase,
        { allowPrivateNetwork }
      )) {
        throw new Error('Invalid extension update codebase URL')
      }
      const info = {
        id: app.appid,
        prodversion,
        timestamp: new Date().getTime(),
        updateUrl
      }

      // XML metadata may describe the update, while request context stays local.
      for (const field of ['status', 'version', 'codebase']) {
        if (updatecheck && Object.hasOwn(updatecheck, field)) {
          info[field] = updatecheck[field]
        }
      }
      return info
    })
}

export const fetchExtensionsInfo = async (
  extensions,
  prodversion,
  {
    allowPrivateNetwork = false,
    maxResponseBytes = MAX_REMOTE_RESPONSE_BYTES,
    maxUrlLength = 1800,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS
  } = {}
) => {
  const jobs = extensions.reduce((acc, { id, updateUrl }) => {
    if (updateUrl) {
      acc[updateUrl] = addIfNew(acc[updateUrl], id)
    }
    return acc
  }, Object.create(null))

  const updateUrls = Object.keys(jobs)
  const preparationErrors = []
  const serverJobs = updateUrls.map(updateUrl => {
    try {
      return {
        batches: createExtensionUpdateBatches(updateUrl, jobs[updateUrl], prodversion, maxUrlLength, { allowPrivateNetwork }),
        updateUrl
      }
    } catch (error) {
      preparationErrors.push({ batch: 0, totalBatches: 0, updateUrl, message: error.message })
      return { batches: [], updateUrl }
    }
  })
  const batchJobs = serverJobs.flatMap(({ batches, updateUrl }) =>
    batches.map((ids, batchIndex) => ({
      batchIndex,
      ids,
      totalBatches: batches.length,
      updateUrl
    }))
  )
  const results = await Promise.allSettled(
    batchJobs.map(({ ids, updateUrl }) =>
      fetchExtensionInfo(updateUrl, ids, prodversion, {
        allowPrivateNetwork,
        maxResponseBytes,
        timeoutMs
      })
    )
  )

  const extensionsInfo = results
    .filter(({ status }) => status === 'fulfilled')
    .map(({ value }) => value)
    .flat()

  const extensionsErrors = [...preparationErrors, ...results.flatMap((result, index) =>
    result.status === 'rejected'
      ? [{
          batch: batchJobs[index].batchIndex + 1,
          totalBatches: batchJobs[index].totalBatches,
          updateUrl: batchJobs[index].updateUrl,
          message: result.reason?.message || String(result.reason)
        }]
      : []
  )]
  const failedServers = new Set(
    extensionsErrors.map(({ updateUrl }) => updateUrl)
  )

  return {
    extensionsGeneralError: null,
    extensionsErrors,
    extensionsInfo,
    extensionsUpdateSummary: {
      batches: batchJobs.length,
      failed: failedServers.size,
      failedBatches: extensionsErrors.length - preparationErrors.length,
      succeeded: serverJobs.length - failedServers.size,
      total: serverJobs.length
    }
  }
}

export const getUserAgentData = async () => {
  let uaFullVersion

  if (navigator.userAgentData?.getHighEntropyValues) {
    try {
      const data = await navigator.userAgentData.getHighEntropyValues([
        'fullVersionList',
        'uaFullVersion'
      ])
      uaFullVersion = getChromiumVersionFromUserAgentData({
        ...data,
        brands: navigator.userAgentData.brands
      })
    } catch (error) {
      console.debug('User-Agent Client Hints unavailable', error)
    }
  }

  if (!uaFullVersion) {
    uaFullVersion = getChromiumVersionFromUserAgentData({
      brands: navigator.userAgentData?.brands
    }) || extractChromiumVersion(navigator.userAgent)
  }

  const platformInfo = await new Promise(resolve =>
    chrome.runtime.getPlatformInfo(resolve)
  )

  return { ...platformInfo, uaFullVersion }
}

export const getStoredConfig = async () => {
  const store = await new Promise(resolve => chrome.storage.local.get(resolve))
  const migrated = migrateStoredConfig(store)

  if ((store.schemaVersion || 0) < CURRENT_SCHEMA_VERSION) {
    await chrome.storage.local.set(migrated)
  }

  return migrated
}

export const getConfig = async () => {
  const [{ arch, os, uaFullVersion }, extensions, self, store] =
    await Promise.all([
      getUserAgentData(),
      getInstalledExtensions(),
      getSelf(),
      getStoredConfig()
    ])

  return {
    ...store,
    arch: store.arch || mapPlatformToArch({ arch, os }),
    currentVersion: uaFullVersion,
    extensions,
    self
  }
}

export const getExtensionsInfo = async (currentVersion, {
  extensionsTrack = false,
  trackExternalExtensionUpdates = false,
  allowInsecureExtensionUpdates = false,
  approvedExternalOrigins = []
} = {}) => {
  const tracking = { extensionsTrack, trackExternalExtensionUpdates, allowInsecureExtensionUpdates }
  const installed = await getInstalledExtensions()
  const checks = await Promise.all(installed.map(async extension => {
    if (isStoreUpdateEndpoint(extension.updateUrl)) return true
    if (!canTrackExternalSources(tracking)) return false
    const source = getExternalSource(extension.updateUrl, canTrackInsecureSources(tracking))
    return source && Array.isArray(approvedExternalOrigins) &&
      approvedExternalOrigins.includes(source.origin)
      ? hasExternalSourcePermission(source)
      : false
  }))
  const extensions = installed.filter((_, index) => checks[index])

  return await fetchExtensionsInfo(extensions, currentVersion)
}
