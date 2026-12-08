import { getBuildSelectionStatus, hasSnapshotRevisionUpdate } from './core.js'
import { getChromiumVersionStatus } from './versions.js'
import { getBadgePresentation, getBadgeStatus } from './badge.js'
import { isStoreUpdateEndpoint } from './extension-updates.js'
import { getExternalSource } from './external-source-permissions.js'

// Pure derived state shared by the popup and the service worker. snapshotNotice
// is popup-local UI memory: acknowledging storage must not hide an open notice.
export const getUpdatePresentation = (config = {}, { snapshotNotice = null } = {}) => {
  const selectionStatus = getBuildSelectionStatus(config)
  const current = selectionStatus === 'valid'
    ? config.versions[config.arch].find(build => build.tag === config.tag)
    : undefined
  const versionStatus = getChromiumVersionStatus(config.currentVersion, current?.version)
  const snapshotRevisionPending = hasSnapshotRevisionUpdate({ ...config, current })
  const retainNotice = config.notifySnapshotRevisions && current &&
    snapshotNotice?.id === current.id && snapshotNotice?.revision === current.revision
  const nextNotice = snapshotRevisionPending || retainNotice
    ? { id: current.id, revision: current.revision }
    : null
  const snapshotRevisionUpdate = Boolean(nextNotice)
  const hasStaleBuildSource = current?.source?.stale === true
  const extensionsInfo = (config.extensionsInfo ?? []).filter(({ updateUrl }) =>
    isStoreUpdateEndpoint(updateUrl) || (config.extensionsTrack === true &&
      config.trackExternalExtensionUpdates === true &&
      Array.isArray(config.approvedExternalOrigins) &&
      config.approvedExternalOrigins.includes(
        getExternalSource(updateUrl, config.allowInsecureExtensionUpdates === true)?.origin
      ))
  )
  const badgeStatus = getBadgeStatus({
    ...config,
    extensionsInfo,
    availableVersion: current?.version,
    snapshotRevisionUpdate
  })
  return {
    current,
    extensionsInfo,
    selectionStatus,
    versionStatus,
    snapshotRevisionPending,
    snapshotRevisionUpdate,
    snapshotNotice: nextNotice,
    hasStaleBuildSource,
    badgeStatus,
    badge: getBadgePresentation(badgeStatus, {
      ...config, hasStaleBuildSource, snapshotRevisionUpdate
    })
  }
}
