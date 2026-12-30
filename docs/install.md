# Install StudyHub and set up a model

English · [简体中文](install.zh-CN.md)

StudyHub is a study plugin for DeepSeek Harness (DSH). DSH runs as a desktop app or as a web page in your browser. You install DSH, add StudyHub through DSH's plugin manager, then connect a model for question generation. For a one-page version to open in your browser, download the [English setup guide](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/StudyHub-5.9.8-Setup.html).

**Three names, one product, and the channel that is newest.** The product is **StudyHub**; DSH installs it as the package `@ericwang1358/dsh-daily-flashcard`; the code, the issues and the release notes are in the repository `dsh-web-studyhub`. A version number appears in two places, and the **GitHub release page is the newest**: npm's `latest` tag can lag behind it, so install the `.tgz` from the release page, as the steps below do.

| Name | What it is | Where the newest version is |
| --- | --- | --- |
| **StudyHub** | the product, in DSH's plugin list and on every screen | — |
| `@ericwang1358/dsh-daily-flashcard` | the package DSH installs and shows after install | the `.tgz` on the GitHub release page; npm's `latest` may be older |
| `dsh-web-studyhub` | the source repository: code, issues, release notes | the GitHub release page (`vX.Y.Z`) |

| Your situation | Start here |
| --- | --- |
| No DSH yet | [Install DSH](#install-dsh), then [install StudyHub in DSH](#install-studyhub-in-dsh) |
| DSH desktop or web is already running | [Install StudyHub in DSH](#install-studyhub-in-dsh). Your models, workspace and profile stay as they are |
| An older StudyHub is installed | [Update StudyHub](#update-studyhub) |

**What you need**

- **Supported DSH versions.** StudyHub 5.9.8 supports DSH 0.4.1-alpha.1, 0.4.0-rc.2, 0.4.0-rc.1, 0.4.0-alpha.2 and 0.4.0-alpha.1, DSH 0.2 releases from `0.2.0-rc.2` and DSH 0.3 prereleases from `0.3.0-alpha.1`; stable DSH `0.3.0` is not in the compatibility range. DSH and StudyHub have separate version numbers.
- **DSH versions tested.** StudyHub 5.9.8 was tested on the Windows web host with DSH 0.4.1-alpha.1 using an isolated profile and a mock model. StudyHub 5.9.7 was tested on 0.4.0-rc.2. StudyHub 5.9.5 was tested on 0.4.0-rc.1. StudyHub 5.9.4 was tested on 0.4.0-alpha.2. StudyHub 5.9.3 was tested on 0.4.0-alpha.1. StudyHub 5.9.2 was tested on 0.3.0-rc.4. StudyHub 5.9.1 was tested on 0.3.0-rc.3 (Chinese and English), 0.3.0-rc.1 and 0.2.2-rc.5. StudyHub 3.7.3 was tested in isolated DSH hosts 0.2.0-rc.2 and 0.2.1-rc.2. The 4.0.0 release was checked in DSH 0.2.1-rc.2; 4.0.1–4.3.5 were not checked in a DSH host before release; 4.4.4 passed the DSH end-to-end check (`npm run qa:dsh`, fake model) in DSH 0.2.0-rc.2 and 0.2.1-rc.2; 4.4.5–5.4.0 were not checked in a DSH host before release; 5.4.1 and 5.4.2 passed the DSH end-to-end check (`npm run qa:dsh`, fake model) in DSH 0.2.2-rc.5; 5.5.0 was not checked in a DSH host before release; 5.5.1 passed the DSH end-to-end check (`npm run qa:dsh`, fake model) in DSH 0.2.2-rc.5; 5.6.0 passed the DSH end-to-end check (`npm run qa:dsh`, fake model) in DSH 0.2.2-rc.5. 5.6.3 passed the same isolated DSH end-to-end check in 0.2.2-rc.5. On DSH 0.2.1-rc.2 use StudyHub 4.0.1 or later: in 3.5.0–3.5.5 every message in **Study Mode** fails with `unknown prompt variable "{{cwd}}"`.
- **DSH 0.4.1-alpha.1** opens new sessions in Agent Mode by default. Before sending a message, open the mode menu above the composer and select **StudyHub · Study Mode (学习模式)**. You can leave Chat and Legacy modes off.
- **DSH 0.3.0-rc.4** limits its built-in Chat mode to available web tools. Start a new session in **Study mode** or **Standard** to work with decks, import material or use StudyHub tools. On 0.3.0-rc.1 through rc.4, Study mode loads the host’s Cordis inspection and document tools when available.
- **A supported computer.** The desktop installers in this guide are for Windows x64 and Macs with Apple silicon. On any other system, check the official DSH site or use the DSH web version.
- **A model, only for AI features.** Generation and explanations need one; see [Configure a model provider](#configure-a-model-provider). Installing, the sample tour, browsing sources and practising existing decks do not.

## Install DSH

Skip this section if DSH already runs on your computer or server.

| Platform | Route |
| --- | --- |
| Windows x64 | [Download the .exe installer](https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe), run it and open DeepSeek Harness. |
| macOS, Apple silicon | [Download the .dmg installer](https://download.deepseek.com/desktop/dsh-latest-macos-arm64.dmg), copy DSH into **Applications** as prompted and open it. |
| Linux, or browser only on any system | Install a Node.js version supported by DSH, then start the web version below. |

The desktop installers come from the [official DSH site](https://www.deepseek.com/en/harness/) and include their own runtime, so they need no Node.js. This guide links only these two verified installers. For an Intel Mac or Windows on ARM, check the official site for current support, or use the web version.

For DSH 0.4.1-alpha.1, use Node.js 24.x (24.22.3 or later) or Node.js 26.13.1 or later. To start the default web version, run this in a terminal:

```sh
npx @deepseek-ai/dsh web
```

To start 0.4.1-alpha.1 specifically, run `npx @deepseek-ai/dsh@0.4.1-alpha.1 web`.

DSH opens at `http://127.0.0.1:3080` by default. Keep the process running while you use DSH. If you already run DSH web, skip this step. The [official run instructions](https://github.com/deepseek-ai/deepseek-harness/blob/master/README.md#run) have the details.

## Install StudyHub in DSH

These steps work in desktop and web DSH. Web users need no desktop client and no new profile.

**A standard install needs one complete package:** `ericwang1358-dsh-daily-flashcard-5.9.8.tgz`. It includes the main StudyHub entry and six components, seven entries in total. Install from its address or the original `.tgz` file; do not extract it or merge the separate component packages on the release page.

1. In DSH, open **Plugins › Add plugin**.
2. Paste the complete package address:

   ```text
   https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz
   ```

3. After it installs, check that the package is `@ericwang1358/dsh-daily-flashcard`, version 5.9.8.
4. Click **Enable** for StudyHub and the components you want. If DSH asks to reload, finish or cancel background tasks first.
5. StudyHub opens by itself the first time. Later, open **StudyHub** from DSH's left sidebar; you do not need to send a chat message first. StudyHub is also a tab in each session and in DSH's right sidebar.

On an empty library, the welcome page leads with **Add source**. To look around first, click **Load the sample and start the tour**. It loads a sample course (one lecture handout, nine cited questions and three weeks of practice history) and starts a short tour (7 steps, a minute or two). Neither needs a model, and **Remove sample data** clears the sample whenever you like.

StudyHub keeps your library in the workspace folder of the current DSH session. If it shows **Open a session first**, start or open a session in DSH.

### If DSH cannot download from GitHub

If the download address fails, or reports `unable to get local issuer certificate`, download the package in your browser and install the local file:

1. [Download the complete 5.9.8 package](https://github.com/EricWang1358/dsh-web-studyhub/releases/download/v5.9.8/ericwang1358-dsh-daily-flashcard-5.9.8.tgz). Its filename should be `ericwang1358-dsh-daily-flashcard-5.9.8.tgz`. The [release page](https://github.com/EricWang1358/dsh-web-studyhub/releases/tag/v5.9.8) lists checksums in `SHA256SUMS-5.9.8.txt`.
2. **Keep the original `.tgz` file; do not extract it.** You do not need to download or merge the separate component packages. GitHub's **Source code** archives are not the plugin install package.
3. In DSH, open **Plugins › Add plugin** and enter the **absolute path to the `.tgz` file itself**, including its filename and `.tgz` extension. For example, on Windows (replace this with your actual saved path):

   ```text
   C:\Users\your-name\Downloads\ericwang1358-dsh-daily-flashcard-5.9.8.tgz
   ```

   Enter the file path, rather than just the Downloads folder or an extracted `package` folder. On Windows, right-click the file and choose **Copy as path**, then remove the surrounding double quotes when pasting.
4. After it installs, check for `@ericwang1358/dsh-daily-flashcard`, version 5.9.8, then click **Enable**.

The file must be on the **computer or server that runs DSH**. With a remote DSH web server, a download path on your laptop does not exist on the server. Copy the file to the server, or use the HTTPS address above.

Installing a local file skips the main package's download from GitHub. Dependencies may still need internet access. If a certificate error remains at that stage, check the network and trusted certificates on the computer or server running DSH.

## Configure a model provider

Question generation, explanations, **Help me understand**, proofreading and translation call a model. Installing, the sample tour, browsing sources and practising existing decks do not. DSH stores the model keys, and StudyHub uses the models you configure there. Model use is billed by your provider.

### Start with the official DeepSeek API

1. Create an API key on the [DeepSeek platform](https://platform.deepseek.com/) and check that the account can call models. Check the provider’s current region and account requirements.
2. In DSH, open **Settings › Models**, enter the key on the DeepSeek card and save it.
3. Choose a model in your session's model picker.

The built-in DeepSeek card needs no endpoint. For a custom integration, use `https://api.deepseek.com` and a supported model ID from the [DeepSeek API documentation](https://api-docs.deepseek.com/).

By default StudyHub generates with the model selected in the main chat input (**Follow current session**). To use a different configured model for questions and explanations only, open StudyHub **Settings › Library & model** and choose a **Generation model**. The main chat's model stays unchanged.

StudyHub has no key field: the key is stored only in DSH. To see whether a model is ready, open StudyHub **Settings › Library & model**. The top of the page shows **Model connected: the model name**, or **Model not connected** with the reason and the steps above. **Model connected** means DSH has a key for that model; whether the key is valid only shows when it is used. After you save the key in DSH, the status updates by itself, and **Check again** reads it at once. Wherever a step needs a model, StudyHub says so first, with a **Go to settings** link, instead of letting the step fail.

### For heavier use, check a Coding Plan first

A Coding Plan can suit heavy use, but only if it gives you an API key and its terms allow DSH and your study use. Before you buy, check:

- which tools and uses the plan permits;
- its dedicated base URL and model IDs;
- its concurrency limits and when the quota resets.

A key alone does not make a plan usable from any application. Some plans allow only named coding tools; the [GLM Coding Plan FAQ](https://docs.bigmodel.cn/cn/coding-plan/faq) (in Chinese) is one example. StudyHub does not promise that any particular plan permits study use, batch generation or audio proofreading.

To add a permitted plan or another provider:

1. In DSH **Settings › Models**, choose **Add model provider**.
2. Pick a provider DSH already lists, enter its key and save. For any other endpoint, choose **Custom model API** and enter the provider's base URL, API protocol, key and model ID.
3. Choose the protocol the endpoint actually supports.

A plan's dedicated endpoint and its ordinary API may draw on different quotas. DSH's [model configuration guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/providers.md) covers the fields.

### Claude and ChatGPT subscriptions are not API keys

DSH's model settings do not accept OAuth subscriptions such as Codex. A Claude Pro/Max or ChatGPT/Codex subscription is not a general API key you can paste into DSH. You can add the separately paid Anthropic or OpenAI API as a third-party provider; it is billed separately from the subscription. See [Claude's explanation of subscription and API billing](https://support.claude.com/en/articles/9876003-i-have-a-paid-claude-subscription-pro-max-team-or-enterprise-plans-why-do-i-have-to-pay-separately-to-use-the-claude-api-and-console) and [OpenAI's explanation of separate API billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform).

### Set up transcription for recordings

Turning recordings into text needs a transcription provider of its own. Add a key in StudyHub **Settings › Material parsing and retrieval › Audio transcription**:

- **Google Gemini** (AI Studio) and **Groq** (Whisper) support recording transcription; availability, free allowances and pricing depend on each provider’s current terms.
- **SiliconFlow SenseVoice** is also supported (particularly convenient in mainland China).

Real-time transcription in **Live class** works with either **Google Gemini** or the **offline local engine** (SenseVoice / Whisper, installed locally with no transcription key), producing bilingual transcripts. After transcription, proofreading and translation use your DSH session model by default, billed by your provider. See [Audio import](audio-import.md) and [Live class](live-class.md).

### Keep keys out of your study files

- Save model keys only in DSH **Settings › Models**.
- Save transcription keys only in StudyHub **Settings › Material parsing and retrieval › Audio transcription**. StudyHub stores them outside the library, so they never appear in exports or backups.
- Never paste a key into a chat, a source, a deck or a setup guide. This guide collects no keys.

## Choose English or Chinese

- On first use, StudyHub follows your browser: Chinese if its preferred language is Chinese, English otherwise.
- Switch with **Interface language** under **Settings › Interface**. This browser remembers your choice.
- Switching does not translate saved sources, questions, notes or file names. New explanations and feedback follow the interface language.
- For a new deck, set the question language in the **Language** field of **Create deck**. To show English under a Chinese question while you practise, use **More › Show English** on the practice toolbar ([details](translate-en.md)).

## Update StudyHub

DSH plugins do not update themselves, and restarting DSH alone keeps the installed version. Your library and settings stay through every update.

In DSH, open **Plugins › StudyHub**. Select **Check for updates** at the top of the page, then review and confirm the upgrade.

**No button?** Older installations still show their original description. Open StudyHub’s own **Settings › Backup, import and updates › About & updates › Check for updates**. If that option is missing or StudyHub won’t open, follow the manual steps below.

**StudyHub missing from the sidebar after an npm or dsh-market install?** Open `@ericwang1358/dsh-daily-flashcard` in DSH’s **Plugins** list. Even if it says **Not running** or reports a version conflict, let DSH finish checking. If you see **Update to 5.9.8** or a later version in the upper right, let background tasks finish, select it and confirm with **Update**. Only reinstall manually if no compatible update appears or the update fails.

A package name alone can resolve to an older release. For npm, enter the name and exact version in **Package name or address**, for example `@ericwang1358/dsh-daily-flashcard@VERSION`. Replace VERSION with a version published on npm. For DSH 0.4.1-alpha.1, use the full GitHub package above.

### Upgrade in one click (2.1.2 and later)

Automatic update checks normally use a 6-hour cache and retry sooner after a failure. **Check for updates** queries immediately, even within that window or with automatic checks off. Checks send no study data and do not install anything. If GitHub's API is rate limited (anonymous requests are capped at 60 an hour per network address, which people sharing one outgoing address can exhaust) or unreachable, StudyHub asks the plain GitHub release page for the newest version instead; that answer carries no release notes, so use the release page link. Only when both routes fail does the page report the failure, and a rate limit is reported as a rate limit with the time it should recover, not as a network problem. When a release is newer than the installed version, a **Version x.y.z available** chip appears in StudyHub's sidebar, where x.y.z is the new version.

**Settings › Backup, import and updates › About & updates** separates the current running version, the installed version and the latest known release. For example, 2.5.8 can still be running while 2.5.10 is installed and waiting for a restart. If 4.0.0 becomes available, you can install it directly and then restart once; the pending restart does not hide that upgrade. The same or an older release is not installed again. A failed check keeps the last known release and shows a separate connection notice.

1. Click the chip, then **Upgrade to x.y.z** and **Upgrade now**.
2. If background tasks are running, StudyHub says how many. **Stop tasks and upgrade** stops them and keeps the parts already finished. You can also wait until they are done.
3. StudyHub downloads the package from the GitHub release, checks its SHA-256 against `SHA256SUMS-x.y.z.txt` and hands it to DSH's plugin manager.
4. What happens next is one of two things, and it cannot be told before the upgrade which your DSH will do:
   - **The new version loads at once** (as seen on DSH 0.2.2-rc.5): there is nothing to restart. The upgrade window is titled **StudyHub x.y.z has been upgraded** and says **No need to restart DSH**. DSH may close the StudyHub page while it installs; open StudyHub again after a moment, and the page that opens is the new version.
   - **DSH needs a restart:** the upgrade window is titled **StudyHub x.y.z is waiting for a restart** and the sidebar shows **Restart DSH to finish the upgrade**. You can keep studying until you restart.
5. If it needs a restart:
   - **Desktop:** quit DSH fully, including the tray icon, and open it again.
   - **Web:** stop the DSH service, start it again the way you usually do (same profile), then reload the page.

Either way, the first time the new version opens it says **Upgraded to x.y.z**, once. Where a restart is needed, reloading the browser alone does not load new plugin code.

If the sidebar still says **Restart DSH to finish the upgrade** after you restarted, make sure DSH was really quit (on desktop, from the tray icon) before you opened it again: a DSH that was only closed to the tray keeps its old process, and StudyHub cannot tell. If DSH was started again after the install and the old version still runs (for example another StudyHub profile on this computer took the upgrade), the chip says **Upgrade did not take effect**. Its page and Settings › Backup, import and updates › About & updates explain the possible causes and offer **Reinstall x.y.z** when a newer release is known, plus the manual steps below. The record of the last install is kept, because another profile may really be waiting for its restart.

**Remind me later** hides the chip for that version. You can still upgrade from **Settings › Backup, import and updates › About & updates**, where **Check for updates** checks at once and **Check for updates automatically** turns the 6-hour check off. If GitHub cannot be reached, StudyHub tries again later.

### Upgrade manually

Use these steps before 2.1.2, when DSH cannot install plugins from inside the app, or after a failed upgrade (the dialog then offers **Upgrade manually instead**). Finish or cancel background tasks first.

1. First download the complete `ericwang1358-dsh-daily-flashcard-VERSION.tgz` from the [latest release](https://github.com/EricWang1358/dsh-web-studyhub/releases/latest). Keep it packed. You can also copy the full `.tgz` download URL from the upgrade dialog.
2. Open DSH's **Plugins** page, find StudyHub and click **Uninstall**.
3. Return to the plugin list, select **Add plugin**, then **Install a third-party plugin** if prompted. In **Package name or address**, enter the full file path or download URL. Select **Install**, then **Enable now** or **Enable**.
4. Restart DSH as in step 5 above.

If you installed the search extension, most upgrades leave it alone: it needs updating only when a release changed the extension itself. Then **Settings › Backup, import and updates › About & updates** says so and offers **Update the search extension**. Whether DSH needs a restart after that update is what the message there says.

## Customise components

The complete package installs seven components. Turn them on or off in **DSH's own plugin manager**; StudyHub has no separate component manager.

| Component in DSH's plugin manager | Provides |
| --- | --- |
| StudyHub | The main package: the StudyHub page and the features every page shares |
| StudyHub · Core | The library runtime that every component shares |
| StudyHub · Materials | **Sources**: PDFs, notes and web pages imported as citable sources |
| StudyHub · Question bank | Decks and questions, with their edit history |
| StudyHub · Question generation | Cited, reviewed questions generated from your sources |
| StudyHub · Practice & review | Spaced review, mock exams and **Mistakes & weak points** |
| StudyHub · Audio | **Audio transcription** and **Live class** |

- **Create deck** needs Materials, Question bank and Question generation.
- Practice, **Mistakes & weak points**, **Mock exam** and **Statistics** need Question bank and Practice & review.
- When a page's components are off, StudyHub hides the page or says the feature is off. Saved sources, decks and progress stay and come back when you turn the component on again.
- Finish related background tasks before you turn a component off.
- Turn on Question bank and Practice & review before you delete a source, so StudyHub can check the saved questions, drafts and study records that cite it.
- If more than one installed package provides a component, turn it off in all of them. An old complete package still provides everything, so update it before you customise.

The release page also has each component as a standalone package. Add one through the same plugin manager.

### Install from the command line

If you manage a DSH web profile from a terminal, keep its profile name. `dsh web` uses the profile `web`:

```sh
dsh plugin --profile web add <package-URL-or-absolute-path>
```

Replace `web` with your own profile name if you use a custom one. For desktop DSH, use the plugin manager. A command-line install works only after desktop DSH is fully quit, including the tray icon.

Use the linked official documentation for current download routes, model availability and account requirements.
