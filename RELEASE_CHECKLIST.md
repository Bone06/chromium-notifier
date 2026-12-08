# Release gates

These gates were mandatory for the 4.2.0 release after 4.1.0. They are additional
to existing signing-key, snapshot-history and packaging checks. A green CI run
does not by itself close an audit or production-deployment gate.

## Release gates (updated 2026-12-08)

- [x] **Repeat the full audit after the structural refactor.** Review both
  projects at recorded candidate commit hashes, including shared presentation,
  popup lifecycle/settings races, storage compatibility, feed contract and
  freshness, update detection, regression coverage and release packaging.
  Run the unit/integration and isolated browser/accessibility suites and complete
  a manual installed-extension smoke test. Record findings, fixes and retests.
  Reviewed notifier code commit `b3a530ed9d04aa25e83916913f4bafabea84d5ee`
  and feed commit `45767bb98710764ca41d8b06789a524c1d2d5740` on
  2026-12-08. The popup/settings lifecycle, storage migration, update and
  snapshot presentation, signed feed v1 validation/freshness, producer schema,
  feed publication and release allowlist were reviewed. Findings fixed in the
  notifier candidate: an unsupported manifest API permission; missing parent
  checks for external/HTTP tracking; reliance on host permission alone for
  servers sharing a permanently allowed host; stale external results after
  permission revocation; and misleading error-level logging for a handled
  transient feed fetch failure. Retests: notifier lint/CSS and 115 unit tests,
  11 isolated Chromium browser tests including axe checks in both palettes and
  light/dark modes, 34-file package staging, and npm audit with zero reported
  vulnerabilities. Feed tests passed 43/43; it has no npm dependencies or
  lockfile, so npm audit does not apply there. In a separate temporary Chromium
  profile, the packaged extension loaded with its pinned ID, verified the live
  `feed-2026-02` signature, read 16 builds, and saved a real platform/tag
  selection without popup errors. The popup was visually inspected. This did
  not exercise the maintainer's active Chromium profile or a real external
  host permission prompt. The elevated security audit below was completed
  separately.
- [x] **Complete an elevated security audit.** Review trust boundaries and
  adversarial cases, not just dependency vulnerability counts: feed signature,
  key lifetime/rotation, replay and stale-cache handling; untrusted JSON/XML/URLs,
  redirects, private-network and DNS limitations; DOM injection and CSP;
  extension-management permissions/messages; request/resource limits; production
  key/file permissions, atomic publication and rollback; dependencies, CI and
  release artifact contents. Use isolated fixtures/staging for destructive or
  adversarial tests, not the live service. Document limits and residual risks.
  Resolve critical/high findings and all other release-blocking findings before
  release; explicitly assess and record disposition of remaining findings.
  Completed 2026-12-08 against notifier `231b5e3` plus the uncommitted audit
  fixes and feed `45767bb`. The review covered signed-feed verification,
  freshness, cache and rotation; external XML/URL ingestion, redirects and
  resource limits; popup DOM/CSP, management API and permissions; producer
  adapters, key access, staging/atomic publication, CI and package contents.
  Two client hardenings were applied: extension-supplied homepage URLs now
  require safe HTTP(S), and external update hosts reject wildcard names and
  private-network names with trailing DNS dots. Tests after the fixes: 115
  notifier unit/integration, 12 isolated browser and 43 feed tests passed;
  package staging included 34 allowed files; npm audit reported zero known
  vulnerabilities. No confirmed critical or high application-code finding
  remains. The local signing key remains readable by CodexSandboxUsers under
  the owner-approved ACL (no compromise reported); this is a consciously
  retained trust boundary, so protect the agent account as a key holder.
  Approved external DNS names may still resolve to private IPs; the feature
  requires explicit user approval, and HTTP needs a second opt-in. The headless
  browser denied an isolated optional-host prompt, so an approved prompt was
  not demonstrated end to end. Production key modes, publication and timers
  are supported by the owner's 2026-12-08 host outputs, not by direct host
  access in this audit turn. Recheck these and the candidate extension before
  publishing, as required by the closure rules below.
  - [x] Local signing-key ACL: on 2026-12-08, the owner confirmed no key
    compromise. The local key files and their directory now have protected
    ACLs: Bone, SYSTEM and Administrators retain full access; CodexSandboxUsers
    retains read/execute access without write access. No key rotation is needed
    for this finding. The production host's key permissions remain a separate
    deployment verification.
  - [x] Harden external-source permissions and make insecure HTTP a separate
    explicit opt-in. Permanent host access is limited to the signed feed and
    Chrome Web Store; external hosts need individual approval. HTTP is off by
    default and needs both its own switch and host approval. Unit and isolated
    browser checks passed. DNS names can still resolve to private addresses
    after validation; review that residual risk during the final security audit.
- [x] **Deploy the audited Chromatic Feed changes to production.** Commit
  `45767bb` was staged from a SHA-256-verified archive on 2026-12-08. All 43
  staged tests passed under Node.js 26 LTS; the old application was retained
  at `/opt/chromium-build-sources.rollback-before-45767bb98710764ca41d8b06789a524c1d2d5740`.
  The existing `feed-2026-02` signer was preserved, with the production key
  owned by `chromium-feed` in a `0700` directory and mode `0600`. Manual
  publisher and health runs succeeded at 18:54 CET. Scheduled runs succeeded
  at 19:04 and 19:10 CET, and both timers remained active with future events.
  The public HTTPS feed and detached signature returned 200; the current
  notifier candidate verified the signature and freshness, and the released
  `v4.1.0` source verified the same signed v1 feed. The scheduled publication
  contained 16 builds, 16 SHA-256 checksums, and no stale sources. ETag
  conditional GET returned 304. The rollback directory remains available.
  - [x] **Production runs Node.js 26 LTS.** On 2026-12-08 at 11:24:40 CET,
    the host installed NodeSource ARM64 package `26.14.0-1nodesource1`.
    `/usr/bin/node` reports `v26.14.0` LTS (Lithium). The health unit uses
    this path directly and the publisher uses it by default, with no
    `NODE_BINARY` override reported. Following the upgrade, health ran at
    11:53:50 CET and the publisher at 12:02:53 CET. Both reported
    `Result=success` and `ExecMainStatus=0`. Recheck the security patch
    level and run the candidate's deployment checks under Node.js 26 LTS.

## Closure rules

Before 4.2.0, snapshot history was checked again on 2026-12-08. Two consecutive
Win_x64 published snapshot positions, 1766063 and 1766159, both resolve to
Chromium 161.0.8210.0. This confirms that revision-only updates remain useful
for Google snapshots. Recent Hibbiki releases in the sampled history instead
advanced the full Chromium version while retaining their revision number.

Audit the candidate before deploying it; finish production and client smoke
verification before publishing the extension release. Findings that materially
change audited code require a targeted re-audit and rerun of affected checks.
Closing a gate requires recorded evidence, not merely a planned action.

The known changes do not currently establish a need for an emergency production
update: the feed v1 schema/signature protocol remains compatible, key generation
is an operator CLI, and the other changes harden validation, health reporting and
release selection. This is a code-based assessment, not a live host health check.
Reassess immediately if a production failure or vulnerability is discovered;
compromise must not wait for the normal release schedule.
