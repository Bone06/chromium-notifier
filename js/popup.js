import { Component, render } from './vendor/preact-11.3.0.mjs'
import { getConfig, getInstalledExtensions } from './utils.js'
import { getUpdatePresentation } from './presentation.js'
import { isStoreUpdateEndpoint } from './extension-updates.js'
import { getExternalSource, hasExternalSourcePermission } from './external-source-permissions.js'
import { html } from './popup/html.js'
import { ChromiumInfo } from './popup/chromium-card.js'
import { ExtensionsInfo } from './popup/extensions-card.js'
import { Header, Section } from './popup/layout.js'
import { Settings } from './popup/settings-card.js'

class App extends Component {
  mounted = false
  extensionsRefreshRequest = 0

  state = {
    checking: false,
    chromiumOpenRequest: 0,
    badgeColors: {},
    extensions: [],
    extensionsErrors: [],
    extensionsGeneralError: null,
    extensionsInfo: [],
    extensionsUpdateSummary: {},
    externalGrants: {},
    managementError: null,
    pendingExtensionIds: [],
    self: {},
    snapshotNotice: null,
    versions: {}
  }

  onCheckNow = () => {
    this.setState({ checking: true })
    chrome.runtime.sendMessage({ type: 'check-now' }, async response => {
      if (chrome.runtime.lastError) {
        console.error(chrome.runtime.lastError)
      }

      let updateAvailable = false
      try {
        if (response?.ok && this.mounted) {
          const config = await getConfig()
          updateAvailable = getUpdatePresentation(config).versionStatus === 'update-available'
        }
      } catch (error) {
        console.error(error)
      } finally {
        if (this.mounted) {
          this.setState(({ chromiumOpenRequest }) => ({
            checking: false,
            chromiumOpenRequest: updateAvailable
              ? chromiumOpenRequest + 1
              : chromiumOpenRequest
          }))
        }
      }
    })
  }

  refreshExtensions = async () => {
    const request = ++this.extensionsRefreshRequest
    const extensions = await getInstalledExtensions()
    const { approvedExternalOrigins = [] } = await new Promise(resolve => chrome.storage.local.get(resolve))
    const sources = [...new Map(extensions.map(({ updateUrl }) => {
      const source = getExternalSource(updateUrl, true)
      return [source?.origin, source]
    }).filter(([origin]) => origin)).values()]
    const externalGrants = Object.fromEntries(await Promise.all(sources.map(async source =>
      [source.origin, Array.isArray(approvedExternalOrigins) &&
        approvedExternalOrigins.includes(source.origin) &&
        await hasExternalSourcePermission(source)]
    )))
    if (this.mounted && request === this.extensionsRefreshRequest) {
      this.setState({ extensions, externalGrants })
    }
  }

  onExternalSourcePermission = async source => {
    try {
      if (this.state.extensionsTrack !== true || this.state.trackExternalExtensionUpdates !== true ||
        (source.insecure && this.state.allowInsecureExtensionUpdates !== true)) return
      const granted = this.state.externalGrants[source.origin] === true
      if (granted) {
        const config = await getConfig()
        await chrome.storage.local.set({
          approvedExternalOrigins: (config.approvedExternalOrigins ?? []).filter(origin =>
            origin !== source.origin),
          extensionsInfo: (config.extensionsInfo ?? []).filter(({ updateUrl }) =>
            getExternalSource(updateUrl, true)?.origin !== source.origin),
          extensionsErrors: (config.extensionsErrors ?? []).filter(({ updateUrl }) =>
            getExternalSource(updateUrl, true)?.origin !== source.origin),
          extensionsUpdateSummary: {}
        })
        if (!['https://bone06.ddns.net/*', 'https://clients2.google.com/*'].includes(source.pattern)) {
          await chrome.permissions.remove({ origins: [source.pattern] })
        }
      } else {
        const approved = await chrome.permissions.request({ origins: [source.pattern] })
        if (approved) {
          const { approvedExternalOrigins = [] } = await new Promise(resolve => chrome.storage.local.get(resolve))
          await chrome.storage.local.set({
            approvedExternalOrigins: [...new Set([
              ...(Array.isArray(approvedExternalOrigins) ? approvedExternalOrigins : []), source.origin
            ])]
          })
          this.onCheckNow()
        }
      }
    } catch (error) {
      console.error(error)
    } finally {
      await this.refreshExtensions().catch(error => console.error(error))
    }
  }

  onManagementChange = () => {
    this.refreshExtensions().catch(error => console.error(error))
  }

  setExtensionPending = (id, pending) => {
    this.setState(({ pendingExtensionIds }) => ({
      pendingExtensionIds: pending
        ? [...new Set([...pendingExtensionIds, id])]
        : pendingExtensionIds.filter(pendingId => pendingId !== id)
    }))
  }

  runManagementAction = async (id, action, operation) => {
    const extension = this.state.extensions.find(item => item.id === id)
    this.setExtensionPending(id, true)
    this.setState({ managementError: null })

    try {
      await operation()
      await this.refreshExtensions()
    } catch (error) {
      this.setState({
        managementError: `Could not ${action} “${extension?.name || id}”: ${
          error?.message || String(error)
        }`
      })
    } finally {
      this.setExtensionPending(id, false)
    }
  }

  onToggleExtension = ({ target: { checked, id } }) => {
    this.runManagementAction(
      id,
      checked ? 'enable' : 'disable',
      () => chrome.management.setEnabled(id, checked)
    )
  }

  onRemoveExtension = ({ currentTarget: { id } }) => {
    this.runManagementAction(
      id,
      'remove',
      () => chrome.management.uninstall(id, { showConfirmDialog: true })
    )
  }

  onStorageChanges = (changes, areaName) => {
    if (areaName !== 'local') {
      return
    }

    this.setState(
      Object.keys(changes).reduce(
        (acc, key) => ({ ...acc, [key]: changes[key].newValue }),
        {}
      ),
      () => {
        this.refreshSnapshotNotice(this.state)
        if (changes.approvedExternalOrigins) this.onManagementChange()
      }
    )
  }

  refreshSnapshotNotice = config => {
    if (!this.mounted) return
    const { current, snapshotRevisionPending: pending, snapshotNotice } = getUpdatePresentation(config, {
      snapshotNotice: this.state.snapshotNotice
    })
    if (this.state.snapshotNotice?.id !== snapshotNotice?.id ||
        this.state.snapshotNotice?.revision !== snapshotNotice?.revision) {
      this.setState({ snapshotNotice })
    }
    if (pending && this.acknowledgedSnapshot !== `${current.id}:${current.revision}`) {
      this.acknowledgedSnapshot = `${current.id}:${current.revision}`
      chrome.storage.local.set({
        snapshotRevisionsSeen: { ...config.snapshotRevisionsSeen, [current.id]: current.revision }
      }).catch(error => console.error(error))
    }
  }

  async componentDidMount () {
    this.mounted = true
    chrome.storage.onChanged.addListener(this.onStorageChanges)
    chrome.management.onDisabled.addListener(this.onManagementChange)
    chrome.management.onEnabled.addListener(this.onManagementChange)
    chrome.management.onInstalled.addListener(this.onManagementChange)
    chrome.management.onUninstalled.addListener(this.onManagementChange)
    chrome.permissions?.onAdded?.addListener(this.onManagementChange)
    chrome.permissions?.onRemoved?.addListener(this.onManagementChange)

    const config = await getConfig()
    if (this.mounted) {
      this.setState(config, () => this.refreshSnapshotNotice(this.state))
      this.refreshExtensions().catch(error => console.error(error))
    }
  }

  componentWillUnmount () {
    this.mounted = false
    this.extensionsRefreshRequest += 1
    chrome.storage.onChanged.removeListener(this.onStorageChanges)
    chrome.management.onDisabled.removeListener(this.onManagementChange)
    chrome.management.onEnabled.removeListener(this.onManagementChange)
    chrome.management.onInstalled.removeListener(this.onManagementChange)
    chrome.management.onUninstalled.removeListener(this.onManagementChange)
    chrome.permissions?.onAdded?.removeListener(this.onManagementChange)
    chrome.permissions?.onRemoved?.removeListener(this.onManagementChange)
  }

  render (
    _props,
    {
      arch,
      allowInsecureExtensionUpdates,
      badgeColors,
      buildFeedKeyId,
      checking,
      chromiumOpenRequest,
      currentVersion,
      extensions,
      extensionsErrors,
      extensionsGeneralError,
      extensionsTrack,
      externalGrants,
      extensionsUpdateSummary,
      lastAttemptAt,
      lastErrorAt,
      lastSuccessAt,
      managementError,
      notifySnapshotRevisions,
      pendingExtensionIds,
      self,
      tag,
      themeMode,
      trackExternalExtensionUpdates,
      accentPalette,
      useCustomColors,
      versions,
      woolyssDataStale,
      woolyssError
    }
  ) {
    const { current, extensionsInfo, selectionStatus, snapshotRevisionUpdate, versionStatus } = getUpdatePresentation(
      this.state, { snapshotNotice: this.state.snapshotNotice }
    )
    const visibleExtensionErrors = (extensionsErrors ?? []).filter(({ updateUrl }) =>
      isStoreUpdateEndpoint(updateUrl) || (extensionsTrack === true &&
        trackExternalExtensionUpdates === true &&
        Array.isArray(this.state.approvedExternalOrigins) &&
        this.state.approvedExternalOrigins.includes(
          getExternalSource(updateUrl, this.state.allowInsecureExtensionUpdates === true)?.origin
        ))
    )

    return html`
      <main class="popup">
      <${Section} className="header-card">
        <${Header} version="${self && self.version}"/>
      <//>

      <${Section}>
        <${ChromiumInfo}
          buildFeedKeyId="${buildFeedKeyId}"
          checking="${checking}"
          chromiumOpenRequest="${chromiumOpenRequest}"
          current="${current}"
          currentVersion="${currentVersion}"
          lastAttemptAt="${lastAttemptAt}"
          lastErrorAt="${lastErrorAt}"
          lastSuccessAt="${lastSuccessAt}"
          onCheckNow="${this.onCheckNow}"
          selectionStatus="${selectionStatus}"
          snapshotRevisionUpdate="${snapshotRevisionUpdate}"
          versionStatus="${versionStatus}"
          woolyssDataStale="${woolyssDataStale}"
          woolyssError="${woolyssError}"
        />
      <//>
      ${extensionsTrack &&
        html`
          <${Section}>
            <${ExtensionsInfo}
              currentVersion="${currentVersion}"
              extensions="${extensions}"
              extensionsErrors="${visibleExtensionErrors}"
              extensionsGeneralError="${extensionsGeneralError}"
              extensionsInfo="${extensionsInfo}"
              extensionsUpdateSummary="${extensionsTrack === true && trackExternalExtensionUpdates === true ? extensionsUpdateSummary : {}}"
              managementError="${managementError}"
              onRemoveExtension="${this.onRemoveExtension}"
              onToggleExtension="${this.onToggleExtension}"
              pendingExtensionIds="${pendingExtensionIds}"
            />
          <//>
        `}

      <${Section}>
        <${Settings}
          accentPalette="${accentPalette}"
          allowInsecureExtensionUpdates="${allowInsecureExtensionUpdates}"
          arch="${arch}"
          badgeColors="${badgeColors}"
          current="${current}"
          extensionsTrack="${extensionsTrack}"
          extensions="${extensions}"
          externalGrants="${externalGrants}"
          onExternalSourcePermission="${this.onExternalSourcePermission}"
          notifySnapshotRevisions="${notifySnapshotRevisions}"
          selectionStatus="${selectionStatus}"
          tag="${tag}"
          themeMode="${themeMode}"
          trackExternalExtensionUpdates="${trackExternalExtensionUpdates}"
          useCustomColors="${useCustomColors}"
          versions="${versions}"
        />
      <//>

      </main>
    `
  }
}

render(
  html`
    <${App} />
  `,
  document.getElementById('app')
)
