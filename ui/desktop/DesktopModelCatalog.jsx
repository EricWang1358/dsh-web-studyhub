import React, { useRef, useState } from 'react';
import { ui } from '../i18n.js';
import { Button, Combobox, Field, InlineMessage } from '../components/index.js';
import { useAsyncAction, useLiveEffect } from '../use-async.js';

export default function DesktopModelCatalog({ loadModels, baseUrl, keyDraft, model, selectModel, disabled }) {
  const [options, setOptions] = useState(null);
  const live = useRef(null);
  const { run, working, error } = useAsyncAction();
  useLiveEffect((isLive) => { live.current = isLive; }, []);

  const fetchModels = () => {
    setOptions(null);
    const isLive = live.current;
    void run('models', async () => {
      const apiKey = keyDraft.trim();
      const { models = [] } = await loadModels({ baseUrl, ...(apiKey ? { apiKey } : {}) });
      if (isLive?.()) setOptions(models.map(({ id, name }) => ({ value: id, label: id, hint: name === id ? undefined : name })));
    });
  };

  if (!loadModels) return null;
  return (
    <>
      <div className="desktop-model__actions">
        <Button busy={working === 'models'} disabled={disabled || !baseUrl} onClick={fetchModels}>{ui('拉取模型列表')}</Button>
      </div>
      {error && <InlineMessage tone="error">{error}</InlineMessage>}
      {options?.length === 0 && <InlineMessage tone="info">{ui('接口没有返回模型，可以手动填写模型名。')}</InlineMessage>}
      {options?.length > 0 && (
        <Field width="full" label={ui('从列表选择模型')}>
          <Combobox value={model} options={options} onChange={selectModel} disabled={disabled} placeholder={ui('从列表选择模型')}
            searchPlaceholder={ui('按模型名或 ID 搜索')} />
        </Field>
      )}
    </>
  );
}
