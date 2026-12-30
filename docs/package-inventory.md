# Package inventory and release compatibility

Evidence checked on 2026-12-16 on the product release tag `v5.9.0` at `e2762b6b232818490854979e482ff149ce32e0e3` and the published releases below. The audited manifests, verification workflows and retrieval policy were unchanged at main `c3cf8f740b188f1dc9a7a909cfee52f6d498f210`. Manifest versions describe the checkout. Release versions describe what a learner can download.

| Runtime | Role and version source | Published install channel | Compatibility boundary |
| --- | --- | --- | --- |
| StudyHub DSH plugin | Main client. The [root manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/package.json) declares 5.9.0. | [5.9.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.0), complete DSH plugin archive. | Node ≥22.19 and the [DSH peer range](#retrieval-compatibility-evidence). [Install guide](install.md) |
| StudyHub Desktop | Main standalone Windows app. The [Desktop manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-desktop/package.json) declares 5.9.0. | [5.9.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.0), Windows x64 EXE, MSI and portable ZIP. The update feed for signed installers reports 5.9.0 for Windows x64. | Uses its own Node runtime, requires WebView2 and reads the same library format as the DSH plugin. [Desktop guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.md) |
| StudyHub TUI | Experimental terminal client. The [TUI manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-tui/package.json) declares 1.0.0. | [1.0.0-preview.4](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4), Windows and Linux x64. The tag's root manifest is 5.6.4. | Node ≥22.19. Terminal audio excludes live microphone recording. The preview notes record an unsettled library startup on the WSL raw terminal used for the check. [TUI guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-tui/README.md) |
| StudyHub Spring | Experimental Java desktop and sync relay. The [Maven parent](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-spring/pom.xml) declares 0.1.1-SNAPSHOT. | [0.1.1-beta.1](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/spring-v0.1.1-beta.1), Windows x64 EXE/MSI, Linux x64 DEB/RPM and relay JAR. The tag's root manifest is 5.4.0. | Reuses the React UI and Node compatibility engine. Its Java-native formats and features can change. Source builds need Java 21. [Spring guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-spring/README.md) |
| StudyHub Retrieval | Optional search companion. The [checked-in DSH manifest](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-retrieval/package.json) declares 4.11.0. | The [5.9.0 main release](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.0) publishes the DSH companion archive and the separate Desktop search archive. Both are offered by the corresponding client's settings. | Host-specific selection and verification are below. |

The supported everyday entry points are the [DSH install guide](install.md) and the [Desktop guide](https://github.com/EricWang1358/dsh-web-studyhub/blob/main/docs/desktop.md). The [English README](../README.md#experimental-clients) and [Chinese README](../README.zh-CN.md#实验客户端) link the two experiments and their limits. The [release diagram](architecture.md#product-runtimes-and-release-channels) maps clients to the shared runtime and the optional search extension.

## Decision on repository, versions and checks

On 2026-12-16 the owner chose to retain the four package directories, release policy and verification routes for [#2520](https://github.com/EricWang1358/dsh-web-studyhub/issues/2520). Desktop and DSH share the runtime and ship under one product tag. TUI and Spring retain their own preview tags. Retrieval follows the installing host. Existing URLs and update feeds continue to point here.

Revisit the decision if a preview repeatedly blocks unrelated main-client changes despite scoped checks, a package needs independent maintainers or a conflicting release cadence, or a verified retrieval pairing fails at installation or fingerprint comparison. Record the failing run or release pair first. Before moving history, rehearse installation from old and new links, update feeds and tag resolution, and verify that the previous repository and release references can be restored. Any change to required checks needs fresh main-only, experiment-only and mixed runs.

## First-reader README check

On 2026-12-10 Taipei time, two fresh agent readers each opened only one README from commit 632aa4ad3d42563bf58f1141d0fae899d2ac4de8. Both received the same three questions about main clients, experimental clients and their versions or compatibility limits. The intervals are upper bounds from opening the file to the answer reaching the reviewer.

| README | Opened | Answer received by | What the reader found |
| --- | --- | --- | --- |
| [English](../README.md) | 02:18:20.388 | 02:18:40 | DSH plugin and standalone Windows Desktop in lines 9 and 48-49. TUI 1.0.0-preview.4 and Spring 0.1.1-beta.1 in lines 52-55, with the terminal audio and WSL limits and the changing Spring formats. |
| [Chinese](../README.zh-CN.md) | 02:18:57.103 | 02:19:15 | The same main clients and DSH range in lines 9 and 48-49. Both preview tags and the same limitations in lines 52-55. |

Both answers arrived within 30 seconds. Each reader identified the inventory link at line 57 as the place to check the full matrix. This timed check exercised raw README text. A human reading the rendered page is a separate check.

## Retrieval compatibility evidence

The published plugin and DSH companion declare this range. It admits selected 0.2 releases, 0.3.0 prereleases from alpha.1 and only 0.4.0-alpha.1, 0.4.0-alpha.2, 0.4.0-rc.1 and 0.4.0-rc.2 from the 0.4 line. Stable 0.3.0 and 0.4.0 are excluded. In isolated Windows profiles, DSH 0.3.0-rc.3 loaded StudyHub 5.9.0 from both the [exact npm version](https://www.npmjs.com/package/@ericwang1358/dsh-daily-flashcard/v/5.9.0) and the [full GitHub archive](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.0/ericwang1358-dsh-daily-flashcard-5.9.0.tgz). The tarballs were byte-identical. DSH also offered an in-place update from an inactive npm 4.13.0 installation. After restarting, the plugin opened and its details page exposed **Check for updates**. These host checks used the DSH web interface with Node 24.22.3.

```text
>=0.2.0-rc.2 <0.2.1 || >=0.2.1-rc.2 <0.2.2 || >=0.2.2-rc.1 <0.2.3 || >=0.2.3-alpha.4 <0.3.0 || >=0.3.0-alpha.1 <0.3.0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1 || 0.4.0-rc.2
```

| Host or provider | Release pairing or fallback | Evidence |
| --- | --- | --- |
| StudyHub plugin 5.9.0 for DSH | Settings requests the DSH companion archive from the running client's exact release. Its published manifest is 5.9.0 and declares Node ≥22.19 and the same `@deepseek-ai/dsh-mcp-client` peer range as the host’s `engines.dsh`. | [Published companion](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.0/ericwang1358-studyhub-retrieval-5.9.0.tgz) · [installer resolution](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/lib/retrieval-extension.js) |
| Desktop 5.9.0 on Windows x64 | Settings selects the separately named Desktop search ZIP and matching checksum list by running app version. Discovery can reuse an existing compatible DSH installation. | [Published Desktop search ZIP](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.0/StudyHub-Desktop-Retrieval-5.9.0-win-x64.zip) · [Desktop policy](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/packages/studyhub-desktop/domain/retrieval-policy.js) · [discovery and installer tests](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/tests/desktop-retrieval.test.mjs) |
| Companion without the batch-ingest capability | Indexing falls back to the single-page ingestion path. The automated test exercises the missing-capability case. | [Index regression](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/tests/retrieval-batch-index.test.mjs) |

### What ran against published bytes

On Windows with Node 24.15.0, the following checks used the host and policy extracted from the release archives.

| Pair | Observation | Limit |
| --- | --- | --- |
| DSH plugin 5.9.0 and DSH companion 5.9.0 | The host selected the downloaded tarball by name. Package ID, peer range, release stamp and code fingerprint matched. With an injected MCP client, entry resolver and repair function, mounting registered exactly one `studyhub` stdio server. Simulated old Node, missing client and missing entry returned `node`, `client` and `server` with no additional registration. | This tests registration and fallback, without starting an embedding service. |
| Windows portable Desktop 5.9.0 and Desktop Retrieval 5.9.0 | The bundled policy chose the Windows ZIP. Its checksum parser matched the ZIP bytes against the shipped list. The companion and bundled `mcp-local-rag` 0.20.0 matched their manifests. The companion code had the same fingerprint as the DSH archive. | No installer, MSI upgrade or live search ran. |
| [Desktop feed](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.0/latest.json) | The feed reported 5.9.0 and both `windows-x86_64` and `windows-x86_64-nsis`. | Feed metadata only. |

Both companions yielded fingerprint `3036f1f48568c6a63aeed8afd24a101e7a9f2f68aafc22cbab06104a816e19bb`. Both plugin releases identify 5.7.2 as the first release with that fingerprint.

### Keeping a previously installed search companion

For each combination below the plugin's version check accepted the installed DSH companion. Its code fingerprint and DSH peer range matched. Using an injected plugin manager and MCP client, the companion registered one `studyhub` stdio server. These checks exercise the published modules without starting an index or a model.

| StudyHub plugin | Installed 5.8.0 companion | Installed 5.9.0 companion | Simulated 5.7.1 installation |
| --- | --- | --- | --- |
| [5.8.0](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.8.0) | Keep | Keep | Offer 5.8.0 |
| [5.9.0](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.0) | Keep | Keep | Offer 5.9.0 |

If a learner updates the plugin from 5.8.0 to 5.9.0, they can leave an installed 5.8.0 search companion in place. A fresh install still selects the companion from the running plugin's release. The last column uses a version stub.

The [release packer](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/scripts/release-alpha.mjs) copies the DSH companion into a staging directory and stamps the root release version on that copy. Its source manifest remains 4.11.0 even at tag `v5.9.0`. The [extension fingerprint test](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/tests/retrieval-extension-build.test.mjs) verifies that a version stamp alone leaves the shipped-code fingerprint unchanged. This pairing evidence covers the listed host and fallback paths. Compatibility of arbitrary pairs of release archives remains unverified.

## Workflow routing

| Workflow | Trigger and current scope |
| --- | --- |
| [verify](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/verify.yml) | Every main push uses the full route. Pull requests use the tested merge tree to select TUI, native Desktop, Spring, listed DSH or UI CSS, audited docs and changelog paths. Shared changes and combinations outside a single supported route run full verification. |
| [browser-smoke](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/browser-smoke.yml) | Called by verify for full, DSH and UI CSS routes. |
| [spring-platform](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/spring-platform.yml) | Called for verify's full and Spring routes, with its own shared-path change detector. An experimental-path or workflow change can block verification. A Spring result on other tested changes is advisory. Supports manual dispatch and Spring-tagged prereleases. |
| [release](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/release.yml) | Main product version tags and manual dispatch for an existing tag. Packages the DSH plugin, its components and the DSH retrieval companion. |
| [release-desktop](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/release-desktop.yml) | Main product version tags and manual dispatch. Builds Windows installers and the Desktop retrieval package, then attaches verified assets when publishing is enabled. |
| [desktop-rust-cache](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/desktop-rust-cache.yml) | Selected Cargo or workflow changes on main, workflow-file pull requests, schedule and manual dispatch. Supplies dependency caches to Desktop releases. |
| [doc-drift](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/doc-drift.yml) and [test-audit](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/test-audit.yml) | Manual doc-drift, scheduled and manual test-audit. Verify also runs their advisory reporting steps. |
| [citation-quality-nightly](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/citation-quality-nightly.yml) | Scheduled and manual on main. Live checks require `QUALITY_NIGHTLY_ENABLED`, a configured budget, request cap and provider setup. |
| [desktop-storage-msi](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/desktop-storage-msi.yml) | Manual Windows storage rehearsal with pinned candidate build, commit and MSI checksums. |
| [storage-durability](https://github.com/EricWang1358/dsh-web-studyhub/blob/e2762b6b232818490854979e482ff149ce32e0e3/.github/workflows/storage-durability.yml) | Scheduled and manual storage durability checks. |

The [TUI preview](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/studyhub-tui-v1.0.0-preview.4) has a separate tag and artifacts. The checked-in main product release workflows select main-product version tags. On 2026-12-16 at `32ea21221`, the GitHub API returned `protected: false` for `main` and an empty applied-rules list. No required check settings changed. The 14 workflow tests ran the checked-in gate logic using Git for Windows Bash, including main-client, experimental and mixed paths. These local tests did not dispatch a release.

## Reproduce the audit

    git rev-parse HEAD
    git rev-parse 'v5.9.0^{commit}'
    git show studyhub-tui-v1.0.0-preview.4:package.json
    git show spring-v0.1.1-beta.1:package.json
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/v5.9.0
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/studyhub-tui-v1.0.0-preview.4
    gh api repos/EricWang1358/dsh-web-studyhub/releases/tags/spring-v0.1.1-beta.1
    gh api repos/EricWang1358/dsh-web-studyhub/branches/main
    gh api repos/EricWang1358/dsh-web-studyhub/rules/branches/main
    node --test tests/ci-workflow-gates.test.mjs
    node --test tests/retrieval-extension-build.test.mjs tests/retrieval-batch-index.test.mjs tests/desktop-retrieval.test.mjs tests/desktop-retrieval-pack.test.mjs tests/retrieval-batch-runtime.test.mjs tests/wp28-retrieval-host.test.mjs tests/retrieval-upgrade-label-1291.test.mjs

The workflow gate suite passed 14/14. The retrieval suites passed 42/42. All eight digests matched the respective release APIs.

| Release asset | SHA-256 from the downloaded bytes |
| --- | --- |
| `ericwang1358-dsh-daily-flashcard-5.8.0.tgz` | `fb83d8ce45f958d53bc404d56dee9de7b2fba9c78fa3996463e434136e249359` |
| `ericwang1358-studyhub-retrieval-5.8.0.tgz` | `6cae21d5b34250793398d2b070b51a53eb970fc4866c4a156c2dd3479ad1ac3d` |
| `ericwang1358-dsh-daily-flashcard-5.9.0.tgz` | `2cb2b3b374dd3d71ffe7517cab13aa643698926b67ee8597af232b9d57293247` |
| `ericwang1358-studyhub-retrieval-5.9.0.tgz` | `473c99d9377e2792bc4e3bea63c827f1da6e2f6a71787bb023f942864286d6b0` |
| `StudyHub-Desktop-5.9.0-win-x64.zip` | `278abaa1c19fc3ce5563a27f2408f4ea1b87b7066e200d6c4dfd7317b2b5a305` |
| `StudyHub-Desktop-Retrieval-5.9.0-win-x64.zip` | `851446e239334d0c91000836bdb43e2f10efe6f5b494e5dbaff06f87f50c7a02` |
| `SHA256SUMS-Desktop-Retrieval-5.9.0.txt` | `66e4e198373a0bf1eb4e82c625433f827692ebbb4d4742a313b5a3d0e297be15` |
| `latest.json` | `3a0aaeb3e62d67072944a26d5a3fcb1f36e0545524e137f3b79316dec52d6413` |

<details>
<summary>Repeat the artifact checks with PowerShell 7, Node, GitHub CLI and tar</summary>

Use the release checkout with dependencies installed. Use fresh `output/qa/compat-580` and `output/qa/compat-590` directories. The commands verify the six downloads before extracting files and running the packaged resolver, registration and policy checks.

```powershell
$ErrorActionPreference = 'Stop'
$repo = 'EricWang1358/dsh-web-studyhub'
$dir = 'output/qa/compat-590'
$rel = gh api "repos/$repo/releases/tags/v5.9.0" | ConvertFrom-Json
if ($LASTEXITCODE -or $rel.tag_name -ne 'v5.9.0') { throw 'Missing release' }
$files = @(
  'ericwang1358-dsh-daily-flashcard-5.9.0.tgz',
  'ericwang1358-studyhub-retrieval-5.9.0.tgz',
  'StudyHub-Desktop-5.9.0-win-x64.zip',
  'StudyHub-Desktop-Retrieval-5.9.0-win-x64.zip',
  'SHA256SUMS-Desktop-Retrieval-5.9.0.txt',
  'latest.json'
)
foreach ($sub in 'host','companion','win') {
  New-Item -ItemType Directory -Force "$dir/$sub" | Out-Null
}
foreach ($file in $files) {
  if (!(Test-Path -LiteralPath "$dir/$file")) {
    gh release download v5.9.0 --repo $repo --pattern $file --dir $dir
    if ($LASTEXITCODE) { throw "Download failed for $file" }
  }
  $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath "$dir/$file").Hash.ToLower()
  if ("sha256:$sha" -ne ($rel.assets | Where-Object name -eq $file).digest) {
    throw "Digest mismatch for $file"
  }
  Write-Output "$sha $file"
}
$prior = 'output/qa/compat-580'
$older = gh api "repos/$repo/releases/tags/v5.8.0" | ConvertFrom-Json
if ($LASTEXITCODE -or $older.tag_name -ne 'v5.8.0') { throw 'Missing previous release' }
foreach ($sub in 'host','companion') {
  New-Item -ItemType Directory -Force "$prior/$sub" | Out-Null
  $file = $files[[int]($sub -eq 'companion')].Replace('5.9.0','5.8.0')
  if (!(Test-Path -LiteralPath "$prior/$file")) {
    gh release download v5.8.0 --repo $repo --pattern $file --dir $prior
    if ($LASTEXITCODE) { throw "Download failed for $file" }
  }
  $sha = (Get-FileHash -Algorithm SHA256 -LiteralPath "$prior/$file").Hash.ToLower()
  if ("sha256:$sha" -ne ($older.assets | Where-Object name -eq $file).digest) {
    throw "Digest mismatch for $file"
  }
  tar -xf "$prior/$file" -C "$prior/$sub"
  if ($LASTEXITCODE) { throw 'Previous archive extraction failed' }
}

tar -xf "$dir/$($files[0])" -C "$dir/host"
if ($LASTEXITCODE) { throw 'Host extraction failed' }
tar -xf "$dir/$($files[1])" -C "$dir/companion"
if ($LASTEXITCODE) { throw 'Companion extraction failed' }
$app = 'StudyHub-Desktop-5.9.0/resources/runtime'
$desktop = "$app/packages/studyhub-desktop"
tar -xf "$dir/$($files[2])" -C $dir "$app/package.json" "$desktop/package.json" "$desktop/domain/retrieval-policy.js"
if ($LASTEXITCODE) { throw 'Desktop extraction failed' }
tar -xf "$dir/$($files[3])" -C "$dir/win" package.json node_modules/mcp-local-rag/package.json batch-server.js check-index.mjs cordis.patch.yml error-text.js heal.js icon.svg index.js locale server.mjs
if ($LASTEXITCODE) { throw 'Search extraction failed' }

@'
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {extensionFingerprint,extensionBuildProblem} from './scripts/extension-fingerprint.mjs';
import {EXTENSION_BUILD as build, extensionRelease, EXTENSION_PACKAGE} from './output/qa/compat-590/host/package/lib/retrieval-extension.js';
import {mount,SERVER_NAME} from './output/qa/compat-590/companion/package/index.js';
import {retrievalReleaseUrls,parseSha256SumsLine,RETRIEVAL_SERVER_NAME} from './output/qa/compat-590/StudyHub-Desktop-5.9.0/resources/runtime/packages/studyhub-desktop/domain/retrieval-policy.js';
const root='output/qa/compat-590',dir=root+'/companion/package';
const pkg=async p=>JSON.parse(await readFile(p+'/package.json','utf8'));
const host=await pkg(root+'/host/package'), companion=await pkg(dir),version=host.version;
const release=extensionRelease(version);
console.log(process.version,host.version,companion.version,release.name,build);
assert.equal(companion.name,EXTENSION_PACKAGE);
assert.equal(companion.version,version);
assert.equal(companion.engines.dsh,host.engines.dsh);
assert.equal(companion.peerDependencies['@deepseek-ai/dsh-mcp-client'],host.engines.dsh);
assert.equal(release.name,'ericwang1358-studyhub-retrieval-5.9.0.tgz');
const fp=await extensionFingerprint(dir);
console.log('hash',fp);
assert.equal(fp,build.fingerprint);
assert.equal(await extensionBuildProblem({dir,build,version}),'');
assert.equal(SERVER_NAME,RETRIEVAL_SERVER_NAME);
const calls=[],ctx={plugin:(client,config)=>calls.push(config)};
const opts={home:resolve(root,'isolated-dsh'),loadClient:async()=>({}),resolveEntry:()=>resolve(dir,'server.mjs'),heal:async()=>({}),warn:()=>{}};
assert.deepEqual(await mount(ctx,opts),{mounted:true});
assert.equal(calls.length,1);
assert.equal(calls[0].serverName,'studyhub');
assert.equal(calls[0].transport,'stdio');
assert.deepEqual(await mount(ctx,{...opts,node:'20.0.0'}),{mounted:false,reason:'node'});
assert.deepEqual(await mount(ctx,{...opts,loadClient:async()=>{throw Error('missing')}}),{mounted:false,reason:'client'});
assert.deepEqual(await mount(ctx,{...opts,resolveEntry:()=>{throw Error('missing')}}),{mounted:false,reason:'server'});
assert.equal(calls.length,1);
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
const desktop=await pkg('output/qa/compat-590/StudyHub-Desktop-5.9.0/resources/runtime/packages/studyhub-desktop'),win=await pkg(root+'/win');
const chosen=retrievalReleaseUrls(desktop.version,'https://github.com/EricWang1358/dsh-web-studyhub/releases/download/');
assert.equal(chosen.name,'StudyHub-Desktop-Retrieval-5.9.0-win-x64.zip');
assert.equal(win.name,companion.name);
assert.equal(win.version,desktop.version);
const digest=createHash('sha256');
for await(const chunk of createReadStream(root+'/'+chosen.name))digest.update(chunk);
const got=digest.digest('hex');
assert.equal(parseSha256SumsLine(await readFile(root+'/'+chosen.checksumsName,'utf8'),chosen.name),got);
const dependency=await pkg(root+'/win/node_modules/mcp-local-rag');
assert.equal(dependency.version,win.dependencies['mcp-local-rag']);
console.log({desktop:desktop.version,companion:win.version,filename:chosen.name,checksum:got,rag:dependency.version});
assert.equal(await extensionFingerprint(root+'/win'),fp);
assert.equal(desktop.version,version);
assert.equal(version,'5.9.0');
const feed=JSON.parse(await readFile(root+'/latest.json','utf8'));
assert.equal(feed.version,version);
for(const id of ['windows-x86_64','windows-x86_64-nsis'])assert.ok(feed.platforms[id]);
console.log('Mount with instrumented MCP client + 3 fallback paths OK');
for (const location of ['output/qa/compat-580', root]) {
  const plugin = await pkg(location + '/host/package');
  const api = await import('./' + location + '/host/package/lib/retrieval-extension.js');
  for (const path of ['output/qa/compat-580/companion/package', dir]) {
    const manifest = await pkg(path);
    assert.equal(manifest.name, api.EXTENSION_PACKAGE);
    assert.equal(manifest.peerDependencies['@deepseek-ai/dsh-mcp-client'], plugin.engines.dsh);
    assert.equal(await extensionFingerprint(path), api.EXTENSION_BUILD.fingerprint);
    const check = installed => api.extensionState({
      get: key => key === 'pluginManager' ? {
        installBundle() { throw Error('Unexpected installation'); },
        listBundles: async () => [{name: manifest.name, version: installed, installed: true, enabled: true}]
      } : undefined
    }, plugin.version, {dir: opts.home});
    const state = await check(manifest.version);
    assert.ok(state.installed && state.enabled && !state.outdated);
    const old = await check('5.7.1');
    assert.ok(old.outdated && old.expected === plugin.version);
    const extension = await import('./' + path + '/index.js');
    const registrations = [];
    const context = {plugin: (client, config) => registrations.push(config)};
    const options = {...opts, resolveEntry: () => resolve(path, 'server.mjs')};
    assert.deepEqual(await extension.mount(context, options), {mounted: true});
    assert.deepEqual(registrations.map(r => [r.serverName, r.transport]), [['studyhub', 'stdio']]);
    console.log(plugin.version, manifest.version, 'keep', '5.7.1 ->', old.expected);
  }
}
'@ | node --input-type=module
if ($LASTEXITCODE) { throw 'Verification failed' }
```

</details>
