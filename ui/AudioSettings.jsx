import { getUiLanguage, ui, uiFormat, uiMessage, useUiLanguage } from './i18n.js';
import React, { useEffect, useRef } from 'react';
import AudioReasoning from './AudioReasoning.jsx';
import { EffortSelect } from './EffortSelect.jsx';
import { useModelEfforts } from './use-model-efforts.js';
import { Badge, Disclosure, Field, Hint, InlineMessage, ProviderCard, ProviderGrid, RadioCard, RadioCardGroup, SecretKeyForm, SegmentedControl, Select, SetupRequired, SettingsSection, Switch, TextInput, Tooltip, useToast } from './components/index.js';
import LiveLocalCard from './LiveLocalCard.jsx';
import LiveLoopbackCard from './LiveLoopbackCard.jsx';
import { KEY_FIELDS, providerOf, providersFor } from '../lib/audio-providers.js';
import { REQUEST_LIMIT_MINUTES } from '../lib/audio-formats.js';
import { TEXT_CONCURRENCY, textConcurrencyLimits } from '../lib/audio-text-concurrency.js';
import { audioFocusPending, audioFocusTarget, requestAudioSettingsFocus, takeAudioSettingsFocus } from './audio-focus.js';
import { useInjectCss } from './shared.js';
import css from './audio-settings.css';
import { setQueryData, useHostQuery } from './host-query.js';
import { useStudy } from './study-context.jsx';
import { hasChatHost } from './hand-off/use-hand-off.js';

export { audioFocusPending, requestAudioSettingsFocus };

/* 音频转写设置：每个服务商一张卡片（三步、真实链接、一个密钥框、验证）。
   转写按 Gemini 免费 → 硅基流动 → Groq → Gemini 付费 的顺序尝试，只配一个也可以。
   付费密钥、模型、并发和推理强度放在「高级」里，用「更快 / 均衡 / 更准」三个预设代替矩阵。
   密钥只写入用户目录下的 audio.json，不进学习库、备份或快照；这里只能看到「已保存」和末四位。 */

/* The card copy that is about this page, not the provider: the three steps (a step links to the provider's console or key page, from
   lib/audio-providers.js), the field's placeholder and a note. Names, badges and every link come from the registry. */
const CARD_COPY = Object.freeze({
  siliconflow: { steps: [{ text: '打开硅基流动，用手机号注册并登录', link: 'consoleUrl' }, { text: '在「API 密钥」页新建一个密钥并复制', link: 'keyUrl' }, { text: '粘贴到下面，点「保存并验证」' }],
    placeholder: '粘贴硅基流动的 API 密钥（sk-…）', note: '只用于转写；校对和翻译仍由 StudyHub 设置的生成模型完成。' },
  groq: { steps: [{ text: '在 Groq 控制台注册并登录', link: 'consoleUrl' }, { text: '在「API Keys」页创建一个密钥并复制', link: 'keyUrl' }, { text: '粘贴到下面，点「保存并验证」' }],
    placeholder: '粘贴 Groq 的 API 密钥（gsk_…）', note: '每分钟和每天都有免费上限，用完会自动换下一个服务。' },
  free: { steps: [{ text: '用 Google 账号登录 AI Studio', link: 'consoleUrl' }, { text: '在「Get API key」页创建一个密钥（这个项目不要开通计费）', link: 'keyUrl' }, { text: '粘贴到下面，点「保存并验证」' }],
    placeholder: '粘贴 AI Studio 的 API 密钥', note: '课堂实录可以用它，也可以用下面的本地转写（声音不上传）。免费额度下 Google 可能用内容改进产品；欧盟、瑞士、英国地区不可用。' },
});
/** One transcription provider: what it is, where to get a key, and the three steps. */
export const PROVIDERS = Object.freeze(Object.fromEntries(Object.entries(CARD_COPY).map(([tier, copy]) => {
  const provider = providerOf(tier);
  return [tier, { tier, field: provider.keyField, name: provider.name, badge: provider.badge, tone: provider.tone || undefined,
    steps: copy.steps.map(({ text, link }) => (link ? { text, href: provider[link] } : { text })), placeholder: copy.placeholder, note: copy.note }];
})));
/** Cards in the order a learner should consider them: mainland China first gets the provider that works there. */
export const providerOrder = (language) => providersFor(language).map((provider) => provider.tier);

const RESULT = (result) => (result.ok ? ui('可用：密钥有效，网络也连得上') : uiFormat('不可用：{0}', [uiMessage(result.message || ui('没有返回原因'))]));

/**
 * One provider's key: paste, save and verify (the check never transcribes), verify a saved key, or clear it. The form is the
 * shared SecretKeyForm: the key input at full width, the actions, then the result message and an optional footnote (rows
 * that cards can line up). `initialResult` shows a check result on first render (previews and tests).
 */
export function ProviderKeyForm({ provider, state, primary = true, onSaved, label, footnote, initialResult = null, className }) {
  const { call, busy } = useStudy();
  const set = (patch) => Promise.resolve(call('audio.settings.set', patch)).then((next) => onSaved?.(next));
  return <SecretKeyForm className={className} name="audio-key" label={label || uiFormat('{0} 的 API 密钥', [ui(provider.name)])} placeholder={ui(provider.placeholder)}
    saved={state} busy={busy} primary={primary} footnote={footnote} initialResult={initialResult} resultText={RESULT}
    onSave={(key) => set({ [provider.field]: key })} onClear={() => set({ [provider.field]: '' })}
    onVerify={() => Promise.resolve(call('audio.test', { tier: provider.tier })).then((report) => report?.[provider.tier] || { ok: false })} />;
}

/* A card's rows (head, saved status, steps, key input, actions, message/footnote)
   share the grid's rows through subgrid, so the same parts line up across cards. */
function KeyCard({ provider, state, onSaved, recommended }) {
  return (
    <ProviderCard data-provider={provider.tier} title={ui(provider.name)} set={!!state?.set}
      badges={<>
        <Badge size="sm" tone={provider.tone === 'success' ? 'success' : 'neutral'}>{ui(provider.badge)}</Badge>
        {recommended && <Badge size="sm" tone="accent">{ui('推荐')}</Badge>}
      </>}
      status={state?.set ? uiFormat('已保存 {0}', [state.hint]) : ui('未配置')}
      steps={provider.steps.map((step) => ({ text: ui(step.text), href: step.href }))}>
      <ProviderKeyForm provider={provider} state={state} onSaved={onSaved} primary={!!recommended}
        footnote={<Hint>{ui(provider.note)}</Hint>} />
    </ProviderCard>
  );
}

/**
 * 「校对与翻译的并行数」. A host that caps how many model calls run together (the desktop app with a local CLI) narrows the choices to what really
 * runs and says so; the saved number is left as it is, and applies again where there is no cap.
 */
function TextConcurrencyField({ view, host, disabled, onChange }) {
  const { max } = textConcurrencyLimits(view, host?.maxConcurrency !== undefined ? { maxConcurrency: host.maxConcurrency } : undefined);
  const saved = view.textConcurrency ?? TEXT_CONCURRENCY.default, standard = Math.min(TEXT_CONCURRENCY.default, max);
  const capped = max < TEXT_CONCURRENCY.max;
  const hint = [
    ui('同时发给生成模型的校对或翻译窗口数，一批录音共用这个数；结果仍按原顺序合并，已完成的部分可以复用。模型回复太频繁或并发太多时会自动降低，稳定后再逐步回升。'),
    capped && uiFormat('当前用本机 CLI 接入，最多同时 {0} 个。', [max]),
    capped && saved > max && saved !== TEXT_CONCURRENCY.default && uiFormat('之前选的 {0} 个现在按 {1} 个运行，换成别的接入方式后照旧生效。', [saved, max]),
  ].filter(Boolean).join(' ');
  return <Field label={ui('校对与翻译的并行数')} hint={hint}>
    <Select value={Math.min(saved, max)} disabled={disabled} onChange={onChange}
      options={Array.from({ length: max }, (_, at) => at + 1)
        .map((count) => ({ value: count, label: count === standard ? uiFormat('{0} 个（默认）', [count]) : uiFormat('{0} 个', [count]) }))} />
  </Field>;
}

/**
 * The gate shown INSTEAD of the audio drop zone while no transcription provider is configured: why, the three steps of
 * the provider that suits the learner's language (with the key field right there), and the way to the full settings.
 */
const GATE_COPY = Object.freeze({
  groq: { why: '录音要先转成文字。推荐 Groq：有免费额度，注册后马上能用。', other: { text: '也可以用 Google Gemini 的免费额度（需海外网络）', tier: 'free', label: '获取 Gemini 密钥' } },
  siliconflow: { why: '录音要先转成文字。推荐硅基流动 SenseVoice：免费 · 国内直连，注册后马上能用。', other: { text: '在海外网络下也可以用 Groq 或 Google Gemini 的免费额度', tier: 'groq', label: '获取 Groq 密钥' } },
});

export function AudioSetupGate({ language = getUiLanguage(), onOpenSettings, onSaved, reason = 'no-provider' }) {
  useInjectCss(css, 'study-audio-settings');
  const lead = providerOrder(language)[0], provider = PROVIDERS[lead], copy = GATE_COPY[lead];
  const others = { text: copy.other.text, href: providerOf(copy.other.tier).keyUrl, label: copy.other.label };
  return (
    <SetupRequired className="audio-setup" icon="audio" title={ui('转写服务还没配置 · 约 2 分钟')}
      why={reason === 'paid-missing' ? ui('选择了「只用付费密钥」，但还没有配置 Gemini 付费密钥。去掉这个勾选，或在音频设置的「高级」里填写付费密钥。')
        : ui(copy.why)}
      steps={reason === 'paid-missing' ? [] : provider.steps.map((step) => ({ text: ui(step.text), href: step.href }))}
      secondary={onOpenSettings ? { label: ui('打开音频设置'), iconEnd: 'arrow-right', onClick: onOpenSettings } : undefined}>
      {reason !== 'paid-missing' && <>
        <ProviderKeyForm className="audio-setup__secret" provider={provider} onSaved={onSaved} label={uiFormat('{0} 的 API 密钥', [ui(provider.name)])} />
        <Hint className="audio-setup-alt">{ui(others.text)} · <a href={others.href} target="_blank" rel="noreferrer">{ui(others.label)}</a></Hint>
      </>}
    </SetupRequired>
  );
}

/**
 * 课堂实录's engine: auto (Gemini when a key is set, otherwise the local engine), always local, or always Gemini; and the local engine's own card
 * (install, progress, remove). An explicit choice is never swapped for the other engine (lib/live-local.js resolveLiveProvider).
 */
export function LiveEngineChoice({ view, disabled = false, onSave, initialLocal = null, initialLoopback = null }) {
  useInjectCss(css, 'study-audio-settings');
  const choice = view.liveProvider || 'auto';
  return <div className="audio-live-engine">
    <h4 className="settings-subtitle">{ui('课堂实录的转写')}</h4>
    <Hint>{ui('仅用于课堂实录边听边转写；导入录音文件请使用上方云端转写服务。')}</Hint>
    <RadioCardGroup legend={ui('课堂实录用哪个引擎')}>
      <RadioCard name="live-provider" value="auto" checked={choice === 'auto'} disabled={disabled} onSelect={value => onSave({ liveProvider: value })}
        title={ui('自动（推荐）')} hint={ui('填了 Gemini 密钥就用 Gemini；没有密钥时用本地转写。')} />
      <RadioCard name="live-provider" value="local" checked={choice === 'local'} disabled={disabled} onSelect={value => onSave({ liveProvider: value })}
        title={ui('本地转写（声音不上传）')} hint={ui('不需要密钥，转写在这台电脑上进行；要先安装。')} />
      <RadioCard name="live-provider" value="gemini" checked={choice === 'gemini'} disabled={disabled} onSelect={value => onSave({ liveProvider: value })}
        title={ui('Gemini（云端）')} hint={ui('需要 Gemini 密钥和海外网络；声音发给 Google。')} />
    </RadioCardGroup>
    {/* 断句停顿: one choice for both engines (LIVE_PAUSE, lib/audio-settings.js); side-effect and next-start timing stay visible in the hint, engine thresholds live in the Tooltip. */}
    <Field group label={ui('断句停顿')} hint={ui('讲课很快、几乎不停顿时选『短』：停顿更短就断句，润色和出题更早能用。选得太短可能把一句话切成两句；下次点「开始实录」或「接着录」时生效，正在录的课不变。')} data-tour="settings-live-pause">
      {({ describedBy }) => <Tooltip layer content={<>{ui('Gemini：多久没有新文字，就算一句话说完。短 / 标准 / 长 = 0.7 / 1.5 / 2.5 秒。')}<br />
        {ui('本地转写：多久没有声音，就算一句话说完。短 / 标准 / 长 = 0.25 / 0.5 / 0.8 秒。')}</>}>
        <SegmentedControl label={ui('断句停顿')} value={['short', 'long'].includes(view.liveSentencePause) ? view.liveSentencePause : 'standard'} disabled={disabled}
          aria-describedby={describedBy} onChange={value => onSave({ liveSentencePause: value })}
          options={[{ value: 'short', label: ui('短 · 讲得快') }, { value: 'standard', label: ui('标准') }, { value: 'long', label: ui('长 · 讲得慢') }]} />
      </Tooltip>}
    </Field>
    <LiveLocalCard settings initialStatus={initialLocal} />
    <LiveLoopbackCard settings hideUnsupported initialStatus={initialLoopback} />
  </div>;
}

export default function AudioSettings({ initialView = null, initialLocal = null, initialLoopback = null }) {
  const { busy, act, call, host } = useStudy();
  const canChat = hasChatHost(host);
  const toast = useToast();
  useInjectCss(css, 'study-audio-settings');
  const language = useUiLanguage();
  const section = useRef(null);
  // The audio settings are the host's shared answer (ui/host-query.js): the settings page, this pane and the usage console all read the one
  // copy, and a save below writes the new copy for all of them. Loaded with call(), not act(): act is single-flight and the page already loads 陪学 through it.
  const { data: view } = useHostQuery('audio.settings.get', {}, { call, enabled: typeof call === 'function', initialData: initialView ?? undefined });
  const model = useModelEfforts(call, { enabled: typeof call === 'function' });
  const setView = (next) => setQueryData('audio.settings.get', {}, next);
  useEffect(() => {
    if (!view || !audioFocusPending() || !section.current) return;
    const field = audioFocusTarget();
    takeAudioSettingsFocus();
    // A link that names a field (the live page's 断句停顿 line) lands on that field, not on the first empty key.
    const named = field && section.current.querySelector(`[data-tour="${field}"]`);
    if (named) {
      named.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      named.querySelector('button[aria-pressed="true"]')?.focus?.({ preventScroll: true });
      return;
    }
    section.current.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    section.current.querySelector('.sh-provider:not(.is-set) input[name="audio-key"]')?.focus?.({ preventScroll: true });
  }, [view]);
  if (!view) return null;
  const save = (patch, message) => act('audio.settings.set', patch, (next) => {
    setView(next); toast.success(message || ui('音频设置已保存'));
  }, { refreshAfter: false });
  const saved = (next) => { if (next) setView(next); };
  const modelField = (field, label) => <Field label={ui(label)}>
    <TextInput key={view[field]} defaultValue={view[field]} disabled={busy}
      onBlur={(event) => event.target.value.trim() !== view[field] && save({ [field]: event.target.value.trim() })} />
  </Field>;
  const configured = KEY_FIELDS.filter((field) => view[field]?.set).length;
  return (
    <SettingsSection className="audio-settings" tour="settings-audio" ref={section} title={ui('音频转写')}
      lead={ui('录音要先转成文字。配一个服务就能用；配了几个时，按 Gemini 免费 → 硅基流动 → Groq → Gemini 付费 的顺序尝试，前一个不行自动换下一个。')}>
      {!configured && <InlineMessage tone="warning">{ui('导入录音文件需先配置下方任一云端转写密钥（约 2 分钟）；若只用课堂实录，可直接装下方的本地转写引擎，不需要密钥。')}</InlineMessage>}
      <h4 className="settings-subtitle">{ui('云端转写密钥（用于导入录音文件）')}</h4>
      <Hint>{ui('硅基流动与 Groq 仅用于导入录音文件；Gemini 既可用于导入录音，也可用于课堂实录。')}</Hint>
      <ProviderGrid>
        {providerOrder(language).map((tier, index) => <KeyCard key={tier} provider={PROVIDERS[tier]} state={view[PROVIDERS[tier].field]}
          onSaved={saved} recommended={index === 0} />)}
      </ProviderGrid>
      <LiveEngineChoice view={view} disabled={!!busy} onSave={patch => save(patch)} initialLocal={initialLocal} initialLoopback={initialLoopback} />
      <Hint className="audio-settings-path">{canChat
        ? uiFormat('密钥只保存在这台电脑：{0}，不会进入学习库、备份或主会话。贴进主会话的内容会被模型看到，所以密钥只在这里填。', [view.settingsFile || '~/.dsh/study/audio.json'])
        : view.settingsFile
          ? uiFormat('密钥只保存在这台电脑：{0}，不会进入学习库或备份。', [view.settingsFile])
          : ui('密钥只保存在这台电脑的本机配置目录里，不会进入学习库或备份。')}</Hint>
      <Disclosure className="audio-advanced settings-disclosure" summaryClassName="settings-disclosure__summary" bodyClassName="settings-disclosure__body" summary={ui('高级')} meta={ui('校对与翻译的推理强度、付费密钥、模型')}>
        <AudioReasoning settings={view} busy={busy} onSave={save} efforts={model.options} modelName={model.model} />
        <div className="audio-paid">
          <h4 className="settings-subtitle">{ui('Gemini 付费密钥（可选）')}</h4>
          <Hint>{ui('来自另一个开通计费并充值的 Google 项目，免费额度都用完时才用；导入时勾选「只用付费密钥」可以完全不经过免费服务。余额用完时请求会失败，不会自动降回免费。')}</Hint>
          <ProviderKeyForm provider={{ tier: 'paid', field: providerOf('paid').keyField, name: providerOf('paid').name, placeholder: '粘贴付费项目的 AI Studio 密钥' }}
            state={view.paidKey} primary={false} onSaved={saved} />
          <Switch name="paidOnlyByDefault" label={ui('导入录音时默认只用付费密钥')} checked={view.paidOnlyByDefault === true} disabled={busy}
            onChange={(value) => save({ paidOnlyByDefault: value })}
            hint={ui('添加录音时，「更多设置」里的「只用付费密钥」会默认勾上，每次仍可单独改。需要先填写上面的付费密钥。')} />
        </div>
        <Disclosure className="audio-expert settings-disclosure" summaryClassName="settings-disclosure__summary" bodyClassName="settings-disclosure__body audio-expert__body" summary={ui('专家选项')} meta={ui('模型、并发')}>
          <Hint>{ui('一般保持默认即可；填错模型名会导致对应步骤失败，清空保存可恢复默认。')}</Hint>
          <Field label={ui('校对与翻译用哪个模型')}>
            <Select value={view.textProvider} disabled={busy} onChange={(value) => save({ textProvider: value })} options={[
              { value: 'auto', label: ui('自动（有生成模型就用它，否则用 Gemini）') },
              { value: 'gemini', label: ui('Gemini（同样先免费后付费）') },
              { value: 'host', label: canChat ? ui('StudyHub 的生成模型（默认跟随主会话）') : ui('StudyHub 设置的生成模型') }]} />
          </Field>
          {modelField('transcribeModel', 'Gemini 转写模型')}
          {view.textProvider !== 'host' && modelField('textModel', 'Gemini 文本模型')}
          {modelField('siliconflowTranscribeModel', '硅基流动转写模型')}
          {modelField('groqTranscribeModel', 'Groq 转写模型')}
          {view.textProvider !== 'host' && modelField('groqTextModel', 'Groq 文本模型')}
          {modelField('liveModel', '课堂实时转写模型')}
          {view.textProvider !== 'host' && modelField('liveTranslateModel', '课堂实时翻译模型')}
          <EffortSelect label={ui('课堂实录的上下文校正推理强度')} description={ui('课堂实录整理时用来修正专业术语和断句；档位越高越细致，但耗时更长。')} value={view.liveCorrectionReasoning || 'low'} efforts={model.options} disabled={busy}
            onChange={value => save({ liveCorrectionReasoning: value })} />
          <TextConcurrencyField view={view} host={host} disabled={busy} onChange={(value) => save({ textConcurrency: value })} />
          <Field label={ui('转写的并行数')}
            hint={ui('同时向转写服务商发送的录音数。免费额度和每分钟限流有限，默认 1 个；后一个录音的转写本来就会和前一个录音的校对、翻译同时进行。')}>
            <Select value={view.transcribeConcurrency ?? 1} disabled={busy} onChange={(value) => save({ transcribeConcurrency: value })}
              options={[1, 2, 3].map((count) => ({ value: count, label: count === 1 ? uiFormat('{0} 个（默认）', [count]) : uiFormat('{0} 个', [count]) }))} />
          </Field>
          <Field label={ui('每次请求最长')}
            hint={ui('录音不超过这个长度就整段发送；更长时按最少的段数平均切开，尽量在停顿处。若长录音经常等不到回应，可以调小。')}>
            <Select value={Math.min(view.partMinutes ?? REQUEST_LIMIT_MINUTES, REQUEST_LIMIT_MINUTES)} disabled={busy} onChange={(value) => save({ partMinutes: value })}
              options={[[45, '45 分钟（推荐：请求最少，最省免费额度）'], [30, '30 分钟'], [20, '20 分钟'], [10, '10 分钟']].map(([minutes, label]) => ({ value: minutes, label: ui(label) }))} />
          </Field>
          <Field label={ui('转写风格')}>
            <Select value={view.mode} disabled={busy} onChange={(value) => save({ mode: value })} options={[
              { value: 'SMART', label: ui('整理（去掉口头禅和重复，自动分段）') },
              { value: 'VERBATIM', label: ui('逐字（保留每个字）') }]} />
          </Field>
        </Disclosure>
      </Disclosure>
    </SettingsSection>
  );
}
