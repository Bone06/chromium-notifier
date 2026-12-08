import {
  getConfig,
  getStoredConfig,
  getExtensionsInfo,
  fetchText,
  fetchTextResponse,
  getUserAgentData,
  isTransientNetworkError,
  retryTransientRequest,
} from './utils.js'
import {
  getBuildFeedErrorState,
  getBuildFeedSuccessState,
  assertBuildFeedFreshness,
  mapPlatformToArch,
  isBuildFeedRollback,
  validateBuildSourcesFeed
} from './core.js'
import { getUpdatePresentation } from './presentation.js'
import { getExternalSource } from './external-source-permissions.js'
import { isStoreUpdateEndpoint } from './extension-updates.js'
import { isTrustedFeedKey, verifySignedBuildFeed } from './feed-signature.js'

const ALARM_NAME = 'main'
const RECOVERY_ALARM_NAME = 'feed-recovery'
const RECOVERY_DELAY_MINUTES = 1
const BUILD_FEED_URL =
  'https://bone06.ddns.net/chromium/versions.json'
const BUILD_FEED_SIGNATURE_URL = `${BUILD_FEED_URL}.sig`
let currentUpdate

const reportBackgroundError = (task, error) => {
  // Chromium may reject an in-flight extension API call after this worker stops.
  if (error?.message !== 'No SW') {
    console.error(`${task} failed`, error)
  }
}

const runBackgroundTask = (task, promise) =>
  promise.catch(error => reportBackgroundError(task, error))

const setRecoveryAlarm = async scheduled => {
  try {
    if (scheduled) {
      await chrome.alarms.create(RECOVERY_ALARM_NAME, {
        delayInMinutes: RECOVERY_DELAY_MINUTES
      })
    } else {
      await chrome.alarms.clear(RECOVERY_ALARM_NAME)
    }
  } catch (error) {
    reportBackgroundError('Feed recovery alarm', error)
  }
}

const fetchBuildFeedOnce = async config => {
  const headers = {}
  let freshCache = false
  try {
    assertBuildFeedFreshness(config.buildFeedGeneratedAt)
    freshCache = true
  } catch { /* Expired cache requires an unconditional, signed response. */ }
  if (
    config.buildFeedEtag &&
    isTrustedFeedKey(config.buildFeedKeyId) &&
    freshCache &&
    config.versions &&
    Object.keys(config.versions).length
  ) {
    headers['If-None-Match'] = config.buildFeedEtag
  }

  const response = await fetchTextResponse(
    BUILD_FEED_URL,
    { headers },
    {
      allowNotModified: true,
      label: 'Chromatic Feed',
      redirect: 'error'
    }
  )
  if (response.notModified) {
    if (!headers['If-None-Match'] || !isTrustedFeedKey(config.buildFeedKeyId)) {
      throw new Error('Build source feed returned 304 without a currently trusted cache')
    }
    assertBuildFeedFreshness(config.buildFeedGeneratedAt)
    return { notModified: true }
  }

  const signatureText = await fetchText(BUILD_FEED_SIGNATURE_URL, {}, {
    label: 'Chromatic Feed signature',
    maxResponseBytes: 4096,
    redirect: 'error'
  })
  try {
    const keyId = await verifySignedBuildFeed(response.text, signatureText)
    return {
      etag: response.etag,
      json: JSON.parse(response.text),
      keyId,
      notModified: false
    }
  } catch (error) {
    throw new Error(
      `${error.message} (build source feed): ${
        response.text.length > 60
          ? response.text.slice(0, 30) + '…' +
            response.text.slice(response.text.length - 30)
          : response.text
      }`,
      { cause: error }
    )
  }
}

const fetchBuildFeed = config => retryTransientRequest(
  () => fetchBuildFeedOnce(config),
  {
    shouldRetry: error => {
      const retry = isTransientNetworkError(error)
      if (retry) {
        console.warn(
          'Transient Chromatic Feed request failed; retrying once.',
          error
        )
      }
      return retry
    }
  }
)

const update = async (...args) => {
  const config = await getConfig()
  const now = Date.now()
  const isRecoveryCheck = args[0] === RECOVERY_ALARM_NAME

  console.debug(new Date(now).toISOString(), args)

  if (!navigator.onLine) {
    const error = new Error('Browser is offline')
    console.debug(`We're not online, aborting.`, config)
    await chrome.storage.local.set(getBuildFeedErrorState(config, error, now))
    if (!isRecoveryCheck) await setRecoveryAlarm(true)
    return
  } else {
    console.debug('updating', config)
  }

  const {
    extensionsTrack
  } = config

  const buildFeedJob = fetchBuildFeed(config)

  const { arch, os, uaFullVersion } = await getUserAgentData()
  const extensionJob = extensionsTrack
    ? getExtensionsInfo(uaFullVersion, config)
    : Promise.resolve(null)
  const [buildFeedResult, extensionResult] = await Promise.allSettled([
    buildFeedJob,
    extensionJob
  ])
  let newState
  let feedSucceeded = false
  let transientFeedFailure = false

  try {
    if (buildFeedResult.status === 'rejected') {
      throw buildFeedResult.reason
    }
    if (buildFeedResult.value.notModified) {
      if (!isTrustedFeedKey(config.buildFeedKeyId)) throw new Error('Cached feed signing key is no longer trusted')
      assertBuildFeedFreshness(config.buildFeedGeneratedAt)
      newState = getBuildFeedSuccessState(config.versions, now)
    } else {
      const { generatedAt, sources, versions } = validateBuildSourcesFeed(
        buildFeedResult.value.json
      )
      assertBuildFeedFreshness(generatedAt)
      if (!isTrustedFeedKey(buildFeedResult.value.keyId)) throw new Error('Feed signing key is no longer trusted')
      if (isBuildFeedRollback(config.buildFeedGeneratedAt, generatedAt)) {
        throw new Error('Signed build source feed is older than the cached feed')
      }
      newState = {
        ...getBuildFeedSuccessState(versions, now),
        buildFeedEtag: buildFeedResult.value.etag,
        buildFeedGeneratedAt: generatedAt,
        buildFeedKeyId: buildFeedResult.value.keyId,
        buildFeedSources: sources
      }
    }
    feedSucceeded = true
  } catch (error) {
    if (buildFeedResult.status === 'rejected' && isTransientNetworkError(buildFeedResult.reason)) {
      console.warn('Chromatic Feed temporarily unavailable; scheduling recovery.', error)
    } else {
      console.error(error)
    }
    newState = getBuildFeedErrorState(config, error, now)
    transientFeedFailure = buildFeedResult.status === 'rejected' &&
      isTransientNetworkError(buildFeedResult.reason)
  }

  if (extensionResult.status === 'fulfilled' && extensionResult.value) {
    Object.assign(newState, extensionResult.value)
  } else if (extensionResult.status === 'rejected') {
    const message = extensionResult.reason?.message || String(
      extensionResult.reason
    )
    console.error(extensionResult.reason)
    newState.extensionsGeneralError = message
  }

  if (feedSucceeded) {
    // Re-read selection and preferences after the network requests finish.
    const stored = await getStoredConfig()
    const { notifySnapshotRevisions, snapshotRevisionsSeen = {}, tag } = stored
    const platform = stored.arch || mapPlatformToArch({ arch, os })
    const builds = newState.versions[platform]
    const selected = Array.isArray(builds) ? builds.find(build => build.tag === tag) : undefined
    if (notifySnapshotRevisions && selected?.channel === 'snapshot' &&
        selected.revision && !snapshotRevisionsSeen?.[selected.id]) {
      newState.snapshotRevisionsSeen = {
        ...snapshotRevisionsSeen,
        [selected.id]: selected.revision
      }
    }
  }
  await chrome.storage.local.set(newState)
  if (feedSucceeded) await setRecoveryAlarm(false)
  else if (transientFeedFailure && !isRecoveryCheck) {
    await setRecoveryAlarm(true)
  }
}

const main = (...args) => {
  if (!currentUpdate) {
    currentUpdate = update(...args).finally(() => {
      currentUpdate = null
    })
  }
  return currentUpdate
}

const ensureAlarm = async () => {
  const alarm = await chrome.alarms.get(ALARM_NAME)
  if (!alarm) {
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 180 })
  }
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  console.debug('Extension installed', reason)
  runBackgroundTask('Alarm setup', ensureAlarm())
  runBackgroundTask('Update check', main(reason))
})

const updateBadge = async () => {
  const config = await getConfig()
  const { uaFullVersion } = await getUserAgentData()
  const { badge } = getUpdatePresentation({ ...config, currentVersion: uaFullVersion })

  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ color: badge.color }),
    chrome.action.setBadgeText({ text: badge.text }),
    chrome.action.setTitle({ title: badge.title })
  ])
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return
  const badgeTask = runBackgroundTask('Badge update', updateBadge())
  const enabled = [changes.extensionsTrack, changes.trackExternalExtensionUpdates, changes.allowInsecureExtensionUpdates]
    .some(change => change?.newValue === true && change.oldValue !== true)
  if (enabled) {
    const check = (async () => {
      if (currentUpdate) await currentUpdate
      if ((await getConfig()).extensionsTrack) await main('tracking-enabled')
    })()
    runBackgroundTask('Extension tracking update', check)
  }
  return badgeTask
})

chrome.permissions?.onRemoved?.addListener(({ origins = [] }) =>
  runBackgroundTask('External permission removal', (async () => {
    const revoked = new Set(origins)
    const config = await getStoredConfig()
    const approved = Array.isArray(config.approvedExternalOrigins)
      ? config.approvedExternalOrigins : []
    const retained = approved.filter(origin =>
      !revoked.has(getExternalSource(origin, true)?.pattern))
    if (retained.length === approved.length) return
    const keep = ({ updateUrl }) => isStoreUpdateEndpoint(updateUrl) ||
      retained.includes(getExternalSource(updateUrl, true)?.origin)
    await chrome.storage.local.set({
      approvedExternalOrigins: retained,
      extensionsInfo: (config.extensionsInfo ?? []).filter(keep),
      extensionsErrors: (config.extensionsErrors ?? []).filter(keep),
      extensionsUpdateSummary: {}
    })
  })())
)

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === ALARM_NAME || alarm.name === RECOVERY_ALARM_NAME) {
    runBackgroundTask('Scheduled update check', main(alarm.name))
  }
})

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== 'check-now') {
    return false
  }

  main('manual')
    .then(() => sendResponse({ ok: true }))
    .catch(error => sendResponse({
      error: error.message || String(error),
      ok: false
    }))
  return true
})

chrome.runtime.onStartup.addListener(() =>
  runBackgroundTask('Startup update check', main('startup'))
)

runBackgroundTask('Alarm setup', ensureAlarm())
