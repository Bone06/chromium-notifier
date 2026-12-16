import { getSafeExtensionUpdateUrl, isStoreUpdateEndpoint } from './extension-updates.js'

export const getExternalSource = (updateUrl, allowInsecure = false) => {
  if (isStoreUpdateEndpoint(updateUrl)) return null
  const url = getSafeExtensionUpdateUrl(updateUrl)
  if (!url || (url.protocol !== 'https:' && !allowInsecure)) return null
  return {
    origin: url.origin,
    pattern: `${url.protocol}//${url.hostname}/*`,
    insecure: url.protocol === 'http:'
  }
}

export const hasExternalSourcePermission = async source =>
  chrome.permissions.contains({ origins: [source.pattern] })

export const canTrackExternalSources = config =>
  config.extensionsTrack === true && config.trackExternalExtensionUpdates === true

export const canTrackInsecureSources = config =>
  canTrackExternalSources(config) && config.allowInsecureExtensionUpdates === true
