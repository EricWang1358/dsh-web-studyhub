# Package inventory and release compatibility

Evidence checked on 2026-12-09 from main at `f59f0a396877013bb75063f2ed69a6cf510f705b` and the published releases below. Manifest versions describe the checkout. Release versions describe what a learner can download.

| Runtime | Role and version source | Published install channel | Compatibility boundary |
| --- | --- | --- | --- |
| StudyHub DSH plugin | Main client. The [root manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/package.json) declares 5.7.0. | [5.7.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.7.0), complete DSH plugin archive. | Node ≥22.19 and the DSH 0.2 family, starting at 0.2.0-rc.2 and below 0.3. [Install guide](install.md) |
| StudyHub Desktop | Main standalone Windows app. The [Desktop manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-desktop/package.json) declares 5.7.0. | [5.7.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.7.0), Windows x64 EXE, MSI and portable ZIP. The update feed for signed installers reports 5.7.0 for Windows x64. | Uses its own Node runtime, requires WebView2 and reads the same library format as the DSH plugin. [Desktop guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.md) |
| StudyHub TUI | Experimental terminal client. The [TUI manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-tui/package.json) declares 1.0.0. | [1.0.0-preview.4](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4), Windows and Linux x64. The tag's root manifest is 5.6.4. | Node ≥22.19. Terminal audio excludes live microphone recording. The preview notes record an unsettled library startup on the WSL raw terminal used for the check. [TUI guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-tui/README.md) |
| StudyHub Spring | Experimental Java desktop and sync relay. The [Maven parent](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-spring/pom.xml) declares 0.1.1-SNAPSHOT. | [0.1.1-beta.1](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/spring-v0.1.1-beta.1), Windows x64 EXE/MSI, Linux x64 DEB/RPM and relay JAR. The tag's root manifest is 5.4.0. | Reuses the React UI and Node compatibility engine. Its Java-native formats and features can change. Source builds need Java 21. [Spring guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-spring/README.md) |
| StudyHub Retrieval | Optional search companion. The [checked-in DSH manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-retrieval/package.json) declares 4.11.0. | The [5.7.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.7.0) publishes the DSH companion archive and the separate Desktop search archive. Both are offered by the corresponding client's settings. | Host-specific selection and verification are below. |

The supported everyday entry points are the [DSH install guide](install.md) and the [Desktop guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.md). The [English README](../README.md#experimental-clients) and [Chinese README](../README.zh-CN.md#实验客户端) link the two experiments and their limits. The [release diagram](architecture.md#product-runtimes-and-release-channels) maps clients to the shared runtime and the optional search extension.

## First-reader README check

On 2026-12-10 Taipei time, two fresh agent readers each opened only one README from commit 632aa4ad3d42563bf58f1141d0fae899d2ac4de8. Both received the same three questions about main clients, experimental clients and their versions or compatibility limits. The intervals are upper bounds from opening the file to the answer reaching the reviewer.

| README | Opened | Answer received by | What the reader found |
| --- | --- | --- | --- |
| [English](../README.md) | 02:18:20.388 | 02:18:40 | DSH plugin and standalone Windows Desktop in lines 9 and 48-49. TUI 1.0.0-preview.4 and Spring 0.1.1-beta.1 in lines 52-55, with the terminal audio and WSL limits and the changing Spring formats. |
| [Chinese](../README.zh-CN.md) | 02:18:57.103 | 02:19:15 | The same main clients and DSH range in lines 9 and 48-49. Both preview tags and the same limitations in lines 52-55. |

Both answers arrived within 30 seconds. Each reader identified the inventory link at line 57 as the place to check the full matrix. This timed check exercised raw README text. A human reading the rendered page is a separate check.

## Retrieval compatibility evidence

| Host or provider | Release pairing or fallback | Evidence |
| --- | --- | --- |
| DSH 5.7.0 | Settings requests the DSH companion archive from the running client's exact release. Its published manifest is 5.7.0 and declares Node ≥22.19 and `@deepseek-ai/dsh-mcp-client` ≥0.2.0-rc.2, <0.3. | [Published companion](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.7.0/ericwang1358-studyhub-retrieval-5.7.0.tgz) · [installer resolution](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/lib/retrieval-extension.js) |
| Desktop 5.7.0 on Windows x64 | Settings selects the separately named Desktop search ZIP and matching checksum list by running app version. Discovery can reuse an existing compatible DSH installation. | [Published Desktop search ZIP](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.7.0/StudyHub-Desktop-Retrieval-5.7.0-win-x64.zip) · [Desktop policy](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/packages/studyhub-desktop/domain/retrieval-policy.js) · [discovery and installer tests](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/tests/desktop-retrieval.test.mjs) |
| Companion without the batch-ingest capability | Indexing falls back to the single-page ingestion path. The automated test exercises the missing-capability case. | [Index regression](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/tests/retrieval-batch-index.test.mjs) |

The [release packer](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/scripts/release-alpha.mjs) copies the DSH companion into a staging directory and stamps the root release version on that copy. Its source manifest remains 4.11.0 even at tag `v5.7.0`. The [extension fingerprint test](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/tests/retrieval-extension-build.test.mjs) verifies that a version stamp alone leaves the shipped-code fingerprint unchanged. This pairing evidence covers the listed host and fallback paths. Compatibility of arbitrary pairs of release archives remains unverified.

## Workflow routing

| Workflow | Trigger and current scope |
| --- | --- |
| [verify](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/verify.yml) | Main pushes and every pull request. The diff routes TUI-only, native Desktop-only, Spring-only, listed DSH or UI CSS paths, and changelog-only changes to their scoped checks. Shared or mixed changes route to full verification and can exercise experimental clients through shared code. |
| [browser-smoke](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/browser-smoke.yml) | Called by verify for full, DSH and UI CSS routes. |
| [spring-platform](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/spring-platform.yml) | Called for verify's full and Spring routes, with its own shared-path change detector. An experimental-path or workflow change can block verification. A Spring result on other tested changes is advisory. Supports manual dispatch and Spring-tagged prereleases. |
| [release](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/release.yml) | Main product version tags and manual dispatch for an existing tag. Packages the DSH plugin, its components and the DSH retrieval companion. |
| [release-desktop](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/release-desktop.yml) | Main product version tags and manual dispatch. Builds Windows installers and the Desktop retrieval package, then attaches verified assets when publishing is enabled. |
| [desktop-rust-cache](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/desktop-rust-cache.yml) | Selected Cargo or workflow changes on main, workflow-file pull requests, schedule and manual dispatch. Supplies dependency caches to Desktop releases. |
| [doc-drift](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/doc-drift.yml) and [test-audit](https://github.com/EricWang1358/dsh-web-studyhub/blob/f59f0a396877013bb75063f2ed69a6cf510f705b/.github/workflows/test-audit.yml) | Manual doc-drift, scheduled and manual test-audit. Verify also runs their advisory reporting steps. |

The [TUI preview](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4) has a separate tag and artifacts. The checked-in main product release workflows select main-product version tags. On 2026-12-09 the GitHub branch API reported no classic protection on `main`, and the applied-rules API returned an empty list.

## Reproduce the audit

    git rev-parse HEAD
    git rev-parse v5.7.0^{commit}
    git show studyhub-tui-v1.0.0-preview.4:package.json
    git show spring-v0.1.1-beta.1:package.json
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/v5.7.0
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/studyhub-tui-v1.0.0-preview.4
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/spring-v0.1.1-beta.1
    gh api repos/EricWang1358/dsh-web-studyhub/branches/main
    gh api repos/EricWang1358/dsh-web-studyhub/rules/branches/main
    node --test tests/retrieval-extension-build.test.mjs tests/retrieval-batch-index.test.mjs tests/desktop-retrieval.test.mjs

For the artifact check, compare the release's asset digest with the downloaded archive and use `tar -xOf <archive>.tgz package/package.json` to read the manifest. The DSH plugin archive matched SHA-256 `636da392b9db1184033870053d80352b7f12c8d2d05a811922989cb4c95406b5` and contained the 5.7.0 manifest and peer range in the table above. The companion matched SHA-256 `8b2acf4f4c0fd87636c05608cd6019faeeffde3125d4c50346cb471529323850`. The published [Desktop update feed](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.7.0/latest.json) matched SHA-256 `f025291bed9558921409a66852e5f91270cbca8160b21a7e933ac174678f342e`.

Repository placement and any change to required CI or version policy await the owner decision in [#2520](https://github.com/EricWang1358/dsh-web-studyhub/issues/2520).
