import { html } from './html.js'
import { DEFAULT_BADGE_COLORS } from '../badge.js'
import { getCompactBuildName, getPlatformDisplayName } from '../core.js'
import { canTrackExternalSources, getExternalSource } from '../external-source-permissions.js'
import {
  changeAccent, changeBadgeColor, changeBoolSetting, changePlatform,
  changeTag, changeTheme
} from './settings-events.js'

export const Settings = ({
  accentPalette,
  arch,
  badgeColors = {},
  current,
  extensionsTrack,
  extensions = [],
  externalGrants = {},
  onExternalSourcePermission,
  allowInsecureExtensionUpdates,
  notifySnapshotRevisions,
  selectionStatus,
  tag,
  themeMode = 'browser',
  trackExternalExtensionUpdates,
  useCustomColors,
  versions
}) => html`
  <details open="${selectionStatus !== 'valid'}">
    <summary>Settings</summary>
    <div class="details-content">
      ${selectionStatus === 'platform-unavailable' &&
        html`
          <p class="setting-warning">
            The selected platform is no longer available. Please choose
            another platform.
          </p>
        `}
      ${selectionStatus === 'tag-unavailable' &&
        html`
          <p class="setting-warning">
            The selected Chromium build is no longer available. Please choose
            another tag.
          </p>
        `}
      <label>
        <p>Platform</p>
        <select
          disabled="${!Object.keys(versions).length}"
          onChange="${changePlatform}"
        >
          <option disabled="${arch && versions[arch]}" value=""
            >Choose platform…</option
          >
          ${selectionStatus === 'platform-unavailable' &&
            html`
              <option disabled selected value="${arch}"
                >${getPlatformDisplayName(arch)} (unavailable)</option
              >
            `}
          ${Object.keys(versions).map(
            archOpt => html`
              <option
                key="${archOpt}"
                selected="${archOpt === arch}"
                value="${archOpt}"
                >${getPlatformDisplayName(archOpt)}</option
              >
            `
          )}
        </select>
      </label>
      <label>
        <p>Tag</p>
        <select disabled="${!arch || !versions[arch]}" onChange="${changeTag}">
          <option disabled="${tag}" value="">Choose tag…</option>
          ${selectionStatus === 'tag-unavailable' &&
            html`
              <option disabled selected value="${tag}"
                >${tag} (unavailable)</option
              >
            `}
          ${arch &&
            versions[arch] &&
            versions[arch].map(
              tagOpts => html`
                <option
                  key="${tagOpts.tag}"
                  selected="${tagOpts.tag === tag}"
                  value="${tagOpts.tag}"
                  >${getCompactBuildName(tagOpts.displayName || tagOpts.tag)}</option
                >
              `
            )}
        </select>
        ${current &&
          html`
            <small class="selected-build-details">
              ${current.displayName || current.tag}
            </small>
          `}
      </label>

      <p style="margin: 1rem 0;">
        <label class="checkbox-setting">
          <input
            checked="${notifySnapshotRevisions}"
            name="notifySnapshotRevisions"
            onChange="${changeBoolSetting}"
            type="checkbox"
          />
          Notify about new snapshot revisions
        </label>
      </p>

      <p style="margin: 1rem 0;">
        <label class="checkbox-setting">
          <input
            checked="${extensionsTrack}"
            name="extensionsTrack"
            onChange="${changeBoolSetting}"
            type="checkbox"
          />
          Track extension updates
        </label>
      </p>

      ${extensionsTrack && html`<p style="margin: 1rem 0;">
        <label class="checkbox-setting">
          <input
            aria-describedby="external-update-warning"
            checked="${trackExternalExtensionUpdates === true}"
            name="trackExternalExtensionUpdates"
            onChange="${changeBoolSetting}"
            type="checkbox"
          />
          Track updates from external sources
        </label>
        <small id="external-update-warning" class="selected-build-details">
          Only approved sources are contacted. Grant access to each trusted server below.
          A permitted server name may resolve to a private network address; enable this only for sources you trust.
        </small>
      </p>`}

      ${canTrackExternalSources({ extensionsTrack, trackExternalExtensionUpdates }) && [...new Map(extensions.map(({ updateUrl }) => {
        const source = getExternalSource(updateUrl, true)
        return [source?.origin, source]
      }).filter(([origin]) => origin)).values()].filter(source =>
        !source.insecure || allowInsecureExtensionUpdates
      ).map(source => html`
        <div key="${source.origin}">
        <p class="external-source-setting">
          <span>${source.origin}${source.insecure ? ' (HTTP)' : ''}</span>
          <button
            onClick="${() => onExternalSourcePermission(source)}"
            type="button"
          >${externalGrants[source.origin] ? 'Revoke access' : 'Allow access'}</button>
        </p>
        ${source.insecure && externalGrants[source.origin] === true && html`
          <small class="selected-build-details">
            HTTP tracking for this source will be removed. Switch to an HTTPS update source when available.
          </small>
        `}
        </div>
      `)}

      ${canTrackExternalSources({ extensionsTrack, trackExternalExtensionUpdates }) && html`<p style="margin: 1rem 0;">
        <label class="checkbox-setting">
          <input
            checked="${allowInsecureExtensionUpdates === true}"
            aria-describedby="insecure-update-warning"
            name="allowInsecureExtensionUpdates"
            onChange="${changeBoolSetting}"
            type="checkbox"
          />
          Allow insecure HTTP sources
        </label>
        <small id="insecure-update-warning" class="selected-build-details">
          HTTP sends update requests without encryption. Network observers can read or alter responses.
          Support for HTTP update sources will be removed in a future release.
          Switch to an HTTPS update source when available.
        </small>
      </p>`}

      <label class="theme-setting">
        <p>Theme</p>
        <select onChange="${changeTheme}">
          <option selected="${themeMode === 'browser'}" value="browser"
            >Browser default</option
          >
          <option selected="${themeMode === 'light'}" value="light"
            >Light</option
          >
          <option selected="${themeMode === 'dark'}" value="dark"
            >Dark</option
          >
        </select>
      </label>

      <label class="accent-setting">
        <p>Interface color</p>
        <select onChange="${changeAccent}">
          <option selected="${accentPalette !== 'teal'}" value="blue">Chromium blue</option>
          <option selected="${accentPalette === 'teal'}" value="teal">Teal</option>
        </select>
      </label>

      <p style="margin: 0;">
        <label class="checkbox-setting">
          <input
            checked="${useCustomColors}"
            name="useCustomColors"
            onChange="${changeBoolSetting}"
            type="checkbox"
          />
          Use custom badge colors
        </label>
      </p>

      ${useCustomColors &&
        html`
          <div class="badge-colors">
            ${[
              ['chromium', 'Chromium updates'],
              ['extensions', 'Extension updates'],
              ['both', 'Chromium + extensions'],
              ['error', 'Errors']
            ].map(([name, label]) => html`
              <label key="${name}">
                <input
                  name="${name}"
                  onChange="${changeBadgeColor}"
                  type="color"
                  value="${badgeColors?.[name] || DEFAULT_BADGE_COLORS[name]}"
                />
                ${label}
              </label>
            `)}
          </div>
        `}

    </div>
  </details>
`
