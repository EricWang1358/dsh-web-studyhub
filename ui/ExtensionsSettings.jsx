import React, { useState } from 'react';
import { ui, uiFormat } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Button, Disclosure, Field, Hint, InlineMessage, Select, SettingsSection, TextInput, useToast } from './components/index.js';
import { AdvancedTools, DetectionLine, providerLabel } from './LargeDocumentCard.jsx';
import ExtensionPanel from './ExtensionPanel.jsx';
import { setRetrievalStatus, useRetrievalStatus } from './retrieval-status.js';
import { useAsyncAction } from './use-async.js';
import css from './large-documents.css';
import { useStudy } from './study-context.jsx';

export { providerLabel };

/* 设置 › 资料解析与检索扩展 › 检索扩展 (WP28, WP28b). The way to search a big textbook is one
   click: convert with a desktop app, install the search extension, build the index of
   a course. Choosing another search tool that DSH exposes, the model download address
   and the hand-made routes are under 高级. Nothing is said to be installed unless the
   host reported it (retrieval.status). */

const NOTHING = { selected: 'builtin', effective: 'builtin', hostCanSearch: false, providers: [], otherTools: [] };
const stripTool = value => String(value ?? '').replace(/^mcp:/, '');

export function endpointSavedMessage(endpoint, desktop = false, desktopHost = false) {
  if (desktopHost) {
    return endpoint
      ? ui('已保存模型下载地址并立即生效。')
      : ui('已恢复默认的模型下载地址并立即生效。');
  }
  if (desktop) {
    return endpoint
      ? ui('已保存模型下载地址。完全退出 DSH 桌面版（包括托盘图标）后重新打开生效。')
      : ui('已恢复默认的模型下载地址。完全退出 DSH 桌面版（包括托盘图标）后重新打开生效。');
  }
  return endpoint
    ? ui('已保存模型下载地址。重启 DSH 后生效。')
    : ui('已恢复默认的模型下载地址。重启 DSH 后生效。');
}

/** Props: initialStatus (skips the first read; tests and previews), courses + defaultCourse (the index). */
export default function ExtensionsSettings({ initialStatus = null, courses = [], defaultCourse = '', onStatus, initialPlan, initialRun }) {
  const toast = useToast();
  const { call, host } = useStudy();
  useInjectCss(css, 'study-large-documents');
  const query = useRetrievalStatus({ call, initialData: initialStatus ?? undefined, enabled: !initialStatus });
  const status = query.data ?? (query.error ? NOTHING : null);
  const [probe, setProbe] = useState(null);
  const { run, working, error } = useAsyncAction({ exclusive: true });
  // The download address shows what the host saved until the learner types one (what is typed is kept when the read lands late).
  const [typedEndpoint, setEndpoint] = useState(null);
  const accept = value => { if (!value) return; setRetrievalStatus(value); onStatus?.(value); };
  const endpoint = typedEndpoint ?? query.data?.hfEndpoint ?? '';
  const current = status || NOTHING;
  const isDesktopApp = !!current.extension?.desktopHost || host?.capabilities?.edition === 'desktop';
  const choose = provider => { setProbe(null); return run('choose', async () => {
    accept(await call('retrieval.set', { provider }));
    toast.success(provider === 'builtin' ? ui('已改为不使用检索。') : ui('已选择检索工具。出题时，超过 15 万字的选择会先用它挑出相关页面。'));
  }); };
  const test = () => { setProbe(null); return run('test', async () => { setProbe(await call('retrieval.test', {})); }); };
  const saveEndpoint = () => run('endpoint', async () => {
    const next = await call('retrieval.endpoint.set', { endpoint });
    accept(next);
    const nextExt = next?.extension ?? current.extension;
    toast.success(endpointSavedMessage(endpoint, !!nextExt?.desktop, !!(nextExt?.desktopHost || isDesktopApp)));
  });
  const mcpOthers = current.otherTools || [];
  const canChoose = current.providers.length > 0 || mcpOthers.length > 0;
  return (
    <SettingsSection className="extensions-settings" tour="settings-extensions" title={ui('检索扩展')}
      lead={isDesktopApp
        ? ui('适合上百页教材，或笔记、讲义累计很多的课程。单次出题选中超过 15 万字并填写「这次想练什么？」时自动先挑相关页面；不超过 15 万字时默认直接发全文，更完整也无需检索。')
        : ui('适合上百页教材，或笔记、讲义累计很多的课程。单次出题选中超过 15 万字并填写「这次想练什么？」时自动先挑相关页面；不超过 15 万字时默认直接发全文，更完整也无需检索。StudyHub 不会替你改任何配置文件。')}>
      <Hint>{ui('还没把扫描件或大 PDF 转成带页码的文字？先在「设置 › 资料解析与检索扩展 › PDF 转换」里安装转换工具，导入后再来建索引。')}</Hint>
      <div className="large-doc__group" data-role="retrieval">
        <h3 className="large-doc__group-title">{ui('检索：只让 AI 看相关页面')}</h3>
        <ExtensionPanel status={status} onStatus={accept} courses={courses} defaultCourse={defaultCourse} initialPlan={initialPlan} initialRun={initialRun} />
      </div>
      <DetectionLine retrieval={current} />
      {/* A provider that is really gone; the search extension whose service did not start says so in its own panel above. */}
      {current.missing && !(current.companion?.notStarted && current.missing === current.companion.id) && <InlineMessage tone="warning" boxed title={uiFormat('之前选择的检索工具「{0}」现在找不到', [stripTool(current.missing)])}>
        {isDesktopApp
          ? ui('已暂时改为不使用检索。请先安装或启动检索扩展，或在下面重新选择。')
          : ui('已暂时改为不使用检索。请确认它在 DSH 里已启用，或在下面重新选择。')}
      </InlineMessage>}
      <Disclosure summary={ui('高级')} meta={isDesktopApp ? (canChoose ? ui('检索工具 · 模型下载地址') : ui('模型下载地址')) : ui('其他检索工具 · 模型下载地址 · 手动配置')} defaultOpen={!!current.missing}>
        <div className="extensions-settings__advanced">
          {canChoose && <div className="extensions-settings__choice">
            <Field className="extensions-settings__choice-field" label={ui('用哪个工具检索')}
              hint={ui('选「不使用检索」时会把选中资料全文发给 AI；单次超过 60 万字会受长度上限阻断，需按章节缩小选择或启用检索。')}>
              <Select className="extensions-settings__select" value={current.effective} disabled={!!working} onChange={choose} options={[
                { value: 'builtin', label: ui('不使用检索（把选中的资料全部交给 AI）') },
                ...current.providers.map(provider => ({ value: provider.id, label: providerLabel(provider) })),
                ...(mcpOthers.length > 0 ? [{ group: ui('其他 MCP 工具'), options: mcpOthers.map(tool => ({ value: `mcp:${tool.name}`, label: providerLabel({ kind: 'mcp', label: tool.label, server: tool.server }) })) }] : [])]} />
            </Field>
            <Button variant="secondary" busy={working === 'test'} disabled={!!working || current.effective === 'builtin'} onClick={test}>{ui('测试')}</Button>
          </div>}
          {error && <InlineMessage className="extensions-settings__result">{error}</InlineMessage>}
          {probe?.ok && <InlineMessage tone={probe.matched || !probe.hits ? 'success' : 'warning'} className="extensions-settings__result">
            {probe.matched ? uiFormat('工具有回应：找到 {0} 段，对应资料里的 {1} 页。', [probe.hits, probe.matched])
              : probe.hits ? uiFormat('工具有回应（{0} 段），但没能对应到你资料里的页面。它索引的可能是别的文件；请把转换后的结果放进它读取的文件夹。', [probe.hits])
                : ui('工具有回应，但没有返回内容。可能还没有建立索引。')}
          </InlineMessage>}
          {probe && !probe.ok && probe.reason !== 'builtin' && <InlineMessage className="extensions-settings__result">{probe.message || ui('检索工具没有回应。')}</InlineMessage>}
          <div className="extensions-settings__endpoint">
            <Field className="extensions-settings__endpoint-field" label={ui('模型下载地址')} width="full"
              hint={isDesktopApp
                ? ui('检索扩展第一次建立索引时，从这个地址下载检索模型。默认地址打不开时可填 Hugging Face 兼容镜像（例如 https://hf-mirror.com），留空恢复默认。保存后会立即生效。')
                : current.extension?.desktop
                  ? ui('检索扩展第一次建立索引时，从这个地址下载检索模型。默认地址打不开时可填 Hugging Face 兼容镜像（例如 https://hf-mirror.com），留空恢复默认。改动在完全退出 DSH 桌面版（包括托盘图标）后重新打开时生效。')
                  : ui('检索扩展第一次建立索引时，从这个地址下载检索模型。默认地址打不开时可填 Hugging Face 兼容镜像（例如 https://hf-mirror.com），留空恢复默认。改动在重启 DSH 后生效。')}>
              <TextInput type="url" value={endpoint} placeholder="https://huggingface.co" disabled={!!working} onChange={event => setEndpoint(event.target.value)} />
            </Field>
            <Button size="sm" variant="secondary" busy={working === 'endpoint'} disabled={!!working} onClick={saveEndpoint}>{ui('保存下载地址')}</Button>
          </div>
          {!isDesktopApp && <AdvancedTools />}
        </div>
      </Disclosure>
    </SettingsSection>
  );
}
