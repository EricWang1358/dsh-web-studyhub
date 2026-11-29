import React from 'react';
import { Box, Text } from 'ink';
import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { truncateDisplay } from '../../render/cjk.js';
import { tryAction } from '../../host/sample-actions.js';

/* The learner's PDF route as mineru.plan reports it (lib/contexts/audio/convert.js): mode, whether a key is saved, whether the upload to the
   effective endpoint was confirmed, and that endpoint. The web panel's rule (ui/PdfConversion.jsx): a cloud conversion is queued only with a key
   and the consent; the consent is given for the full address shown. */
export interface MinerUCloudPlan {
  mode?: string;
  tokenSet?: boolean;
  acknowledged?: boolean;
  effectiveBaseUrl?: string;
}

/** What mineru.settings.get answers (lib/contexts/audio/mineru-settings.js publicMineruSettings), as far as the cloud gate reads it. */
export interface MinerUSettingsView {
  mode?: string;
  acknowledged?: boolean;
  effectiveBaseUrl?: string;
  token?: { set?: boolean };
}

/** The plan's cloud fields from the saved settings, read again when a consent was refused because Settings moved. */
export function cloudPlanOfSettings(settings: MinerUSettingsView): MinerUCloudPlan {
  return {
    ...(typeof settings.mode === 'string' ? { mode: settings.mode } : {}),
    tokenSet: !!settings.token?.set,
    acknowledged: !!settings.acknowledged,
    ...(typeof settings.effectiveBaseUrl === 'string' ? { effectiveBaseUrl: settings.effectiveBaseUrl } : {}),
  };
}

export type CloudBlock = 'no-token' | 'no-ack' | null;

export interface CloudGate {
  cloud: boolean;
  host: string;
  url: string;
  blocked: CloudBlock;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

export function cloudGateOf(plan: MinerUCloudPlan | undefined | null): CloudGate {
  const cloud = plan?.mode === 'cloud';
  const url = typeof plan?.effectiveBaseUrl === 'string' ? plan.effectiveBaseUrl : '';
  const blocked: CloudBlock = !cloud ? null : !plan?.tokenSet ? 'no-token' : !plan?.acknowledged ? 'no-ack' : null;
  return { cloud, host: url ? hostOf(url) : '', url, blocked };
}

/** The upload consent, recorded by the same backend call the web panel's confirm dialog and Settings make. */
export const CLOUD_ACK_ACTION = 'mineru.settings.set';

/** The history-record fields the cloud route reads. */
interface CloudHistoryRecord {
  route?: string;
  status: string;
  canRetry?: boolean;
  live?: boolean;
  failure?: { code?: string };
}

// A cloud record that failed on one page over the cloud size limit has nothing to resume: only the local route can take it (the web job card hides 接着做 for it too).
export function isCloudPageTooLarge(rec: CloudHistoryRecord): boolean {
  return rec.route === 'cloud' && rec.failure?.code === 'page-too-large';
}

// 改用本机 (same gate as ui/PdfConvertJob.jsx `cloudCanSwitch`): a failed or interrupted cloud record that is not running, and that can resume
// or failed on a page too large for the cloud (that one can only go local).
export function canSwitchToLocalRecord(rec: CloudHistoryRecord | undefined): boolean {
  if (!rec || rec.route !== 'cloud' || rec.live) return false;
  if (rec.status !== 'failed' && rec.status !== 'interrupted') return false;
  return rec.canRetry === true || rec.failure?.code === 'page-too-large' || rec.canRetry === undefined;
}

/** Records the upload consent for the address shown. If Settings moved meanwhile the backend refuses it (endpoint-changed): then `patch` carries the
    cloud fields as they are now. Otherwise `patch` is the saved consent. `failed` is set when it could not be saved. */
export async function saveCloudConsent(
  host: Parameters<typeof tryAction>[0],
  shown: string | undefined,
  alive: () => boolean,
): Promise<{ failed?: { code?: string; message?: string }; patch?: MinerUCloudPlan }> {
  const res = await tryAction<MinerUCloudPlan>(host, CLOUD_ACK_ACTION, { acknowledge: true, ...(shown ? { endpoint: shown } : {}) });
  if (!alive()) return {};
  if (!res.ok || !res.value) {
    const failed = { code: res.error?.code, message: res.error?.message };
    if (res.error?.code !== 'endpoint-changed') return { failed };
    const now = await tryAction<MinerUSettingsView>(host, 'mineru.settings.get', {});
    return { failed, ...(alive() && now.ok && now.value ? { patch: cloudPlanOfSettings(now.value) } : {}) };
  }
  return { patch: { acknowledged: !!res.value.acknowledged, ...(res.value.effectiveBaseUrl || shown ? { effectiveBaseUrl: res.value.effectiveBaseUrl || shown } : {}) } };
}

/** What the confirm box says on the cloud route: where the file goes, and what stops it (no key: the web Settings; no consent: [a] here). */
export function MinerUCloudLines({ gate, lang, width, ell, gt }: { gate: CloudGate; lang: UiLanguage; width: number; ell: string; gt: string }) {
  const theme = useTheme();
  if (!gate.cloud) return null;
  // The same place, in the same words, as this modal's other settings guidance (MinerUModal.tsx).
  const settings = t(lang, `StudyHub Desktop「设置 ${gt} PDF 转换」`, 'StudyHub Desktop "Settings > PDF conversion"');
  return (
    <Box flexDirection="column" width={width}>
      <Text color={theme.accent} wrap="truncate-end">
        {truncateDisplay(
          t(lang, `云端解析：文件会上传到 ${gate.host || '-'}`, `Cloud conversion: the file will be uploaded to ${gate.host || '-'}`),
          width,
          ell,
        )}
      </Text>
      {gate.blocked === 'no-token' ? (
        <Text color={theme.warning} wrap="wrap">
          {t(
            lang,
            `还没有云端密钥：请在 ${settings}填写，或在那里改回本机。`,
            `No cloud key yet: enter it in ${settings}, or switch back to local there.`,
          )}
        </Text>
      ) : gate.blocked === 'no-ack' ? (
        <Text color={theme.warning} wrap="wrap">
          {t(
            lang,
            `PDF 会上传到 ${gate.url}，还没有确认：按 [a] 同意（也可在 ${settings}确认）。`,
            `PDFs will be uploaded to ${gate.url}, not confirmed yet: press [a] to allow it (or confirm in ${settings}).`,
          )}
        </Text>
      ) : null}
    </Box>
  );
}
