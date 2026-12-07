import React, { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { useKeyScope } from './components/key-dispatcher.js';
import { isPlainKey } from './input/global-router.js';
import type { BindingSnapshot, CommandPaletteItem, DesktopConfigSnapshot, PageId, ThemeId, UiLanguage, ViewProps } from './types/contracts.js';
import { t, useTuiStore } from './state/store.js';
import { computeSnapshotFingerprint } from './state/snapshot-fingerprint.js';
import type { TuiHost } from './host/tui-host.js';
import { Panel } from './components/Panel.js';
import { Spinner } from './components/shell-chrome.js';
import { useTheme } from './theme/tokens.js';
import { nextThemeId } from './theme/index.js';
import { AppShell } from './shell/AppShell.js';
import { createDefaultShellActions, type ShellActions } from './shell/actions.js';
import type { TuiUsageData } from './host/tui-usage.js';
import { formatRuntimeError } from './runtime-errors.js';
import { notifyConfigProblemOnce } from './shell/data.js';
export { RootErrorBoundary, StartupFailureBanner } from './RootErrorBoundary.js';

type TuiPrefsModule = typeof import('./host/tui-prefs.js');
type TuiUsageModule = typeof import('./host/tui-usage.js');

let tuiPrefsModPromise: Promise<TuiPrefsModule> | null = null;
function loadTuiPrefsModule(): Promise<TuiPrefsModule> {
  if (!tuiPrefsModPromise) {
    tuiPrefsModPromise = import('./host/tui-prefs.js').catch((err) => {
      tuiPrefsModPromise = null;
      throw err;
    });
  }
  return tuiPrefsModPromise;
}

let tuiUsageModPromise: Promise<TuiUsageModule> | null = null;
function loadTuiUsageModule(): Promise<TuiUsageModule> {
  if (!tuiUsageModPromise) {
    tuiUsageModPromise = import('./host/tui-usage.js').catch((err) => {
      tuiUsageModPromise = null;
      throw err;
    });
  }
  return tuiUsageModPromise;
}

function saveTuiPreferencesLazy(
  patch: Parameters<TuiPrefsModule['saveTuiPreferences']>[0],
  location: Parameters<TuiPrefsModule['saveTuiPreferences']>[1],
): void {
  void loadTuiPrefsModule()
    .then((m) => m.saveTuiPreferences(patch, location))
    .catch(() => {});
}

// Lazy-load all views & voice pack modal for fast cold start, tiny App.mjs (~51 KB), and lower idle RSS.
const LibraryView = lazy(() => import('./views/library/LibraryView.js').then((m) => ({ default: m.LibraryView })));

const VoicePackModal = lazy(() => import('./views/library/VoicePackModal.js').then((m) => ({ default: m.VoicePackModal })));

const ReviewView = lazy(() => import('./views/review/ReviewView.js').then((m) => ({ default: m.ReviewView })));
const SourcesView = lazy(() => import('./views/sources/SourcesView.js').then((m) => ({ default: m.SourcesView })));
const GenerateView = lazy(() => import('./views/generate/GenerateView.js').then((m) => ({ default: m.GenerateView })));
const WrongBookView = lazy(() => import('./views/wrongbook/WrongBookView.js').then((m) => ({ default: m.WrongBookView })));
const ExamView = lazy(() => import('./views/exam/ExamView.js').then((m) => ({ default: m.ExamView })));
const DashboardView = lazy(() => import('./views/dashboard/DashboardView.js').then((m) => ({ default: m.DashboardView })));
const BookView = lazy(() => import('./views/book/BookView.js').then((m) => ({ default: m.BookView })));
const SkeletonView = lazy(() => import('./views/skeleton/SkeletonView.js').then((m) => ({ default: m.SkeletonView })));
const ExamCoachView = lazy(() => import('./views/examcoach/ExamCoachView.js').then((m) => ({ default: m.ExamCoachView })));
const ExamPrepView = lazy(() => import('./views/examprep/ExamPrepView.js').then((m) => ({ default: m.ExamPrepView })));
const NotesView = lazy(() => import('./views/notes/NotesView.js').then((m) => ({ default: m.NotesView })));
const BoardView = lazy(() => import('./views/board/BoardView.js').then((m) => ({ default: m.BoardView })));
const TasksView = lazy(() => import('./views/tasks/TasksView.js').then((m) => ({ default: m.TasksView })));
const AudioView = lazy(() => import('./views/audio/AudioView.js').then((m) => ({ default: m.AudioView })));
const SettingsView = lazy(() => import('./views/settings/SettingsView.js').then((m) => ({ default: m.SettingsView })));

interface ErrorBoundaryProps {
  page: PageId;
  lang: UiLanguage;
  isActive: boolean;
  onReset: () => void;
  onGoLibrary: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: unknown;
}

export class ViewErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { hasError: true, error };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (prevProps.page !== this.props.page && this.state.hasError) {
      this.setState({ hasError: false, error: null });
    }
  }

  override render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    const { page, lang, isActive, onReset, onGoLibrary } = this.props;
    return (
      <ViewCrashFallback
        page={page}
        error={this.state.error}
        lang={lang}
        isActive={isActive}
        onRetry={() => {
          this.setState({ hasError: false, error: null });
          onReset();
        }}
        onGoLibrary={() => {
          this.setState({ hasError: false, error: null });
          onGoLibrary();
        }}
      />
    );
  }
}

function ViewCrashFallback({
  page,
  error,
  lang,
  isActive,
  onRetry,
  onGoLibrary,
}: {
  page: PageId;
  error: unknown;
  lang: UiLanguage;
  isActive: boolean;
  onRetry: () => void;
  onGoLibrary: () => void;
}) {
  const theme = useTheme();
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  useKeyScope({
    id: 'App:crash-fallback',
    active: isActive,
    onKey: (input, key) => {
      if (!isPlainKey(input, key)) return false;
      if (input === 'r' || input === 'R') {
        onRetry();
        return true;
      }
      if (input === '1') {
        onGoLibrary();
        return true;
      }
      return false;
    },
  });
  const summary = formatRuntimeError(error, {
    maxLength: 240,
    ascii: asciiMode,
    fallback: t(lang, '未知页面渲染错误', 'Unknown view rendering error'),
  });
  return (
    <Box flexDirection="column" padding={1}>
      <Panel
        title={t(lang, '页面渲染异常', 'View Error')}
        subtitle={page}
        icon={asciiMode ? '!' : '▲'}
        tone="error"
        focused
      >
        <Text color={theme.error}>{summary}</Text>
        <Box marginTop={1}>
          <Text color={theme.muted}>
            {t(lang, '按 [r] 重试当前页面，或按 [1] 返回学习库。', 'Press [r] to retry, or [1] to return to Library.')}
          </Text>
        </Box>
      </Panel>
    </Box>
  );
}

function LazyFallback({ lang }: { lang: UiLanguage }) {
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const ell = asciiMode ? '...' : '…';
  return (
    <Box padding={1}>
      <Spinner label={t(lang, `正在加载页面${ell}`, `Loading view${ell}`)} tone="primary" />
    </Box>
  );
}

export interface StudyHubTuiAppProps {
  host: TuiHost;
  initialPage?: PageId;
  initialTheme?: ThemeId;
  initialLanguage?: UiLanguage;
  initialAsciiMode?: boolean;
  autoLaunchpad?: boolean;
  onExit?: () => void;
}

export function StudyHubTuiApp({
  host,
  initialPage,
  initialTheme,
  initialLanguage,
  initialAsciiMode,
  autoLaunchpad = true,
  onExit,
}: StudyHubTuiAppProps) {
  const lang = useTuiStore((s) => s.preferences.language);
  const mountedRef = useRef(true);
  const syncEpochRef = useRef(0);
  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const syncPendingRef = useRef(false);
  const syncPendingSilentRef = useRef(true);
  const lightSyncInFlightRef = useRef<Promise<void> | null>(null);
  const lightSyncPendingRef = useRef(false);
  const lastSnapshotFingerprintRef = useRef<string | null>(null);
  const lastBindingJsonRef = useRef<string | null>(null);
  const lastConfigJsonRef = useRef<string | null>(null);
  const lastLibraryRootRef = useRef<string | null | undefined>(undefined);
  const lastBindingRootRef = useRef<string | null | undefined>(undefined);
  const lastConfigProblemKeyRef = useRef<string | null>(null);

  const applyConfigSnapshot = useCallback((cfg: DesktopConfigSnapshot | null | undefined) => {
    if (!cfg) return;
    lastLibraryRootRef.current = cfg.libraryRoot ?? null;
    const cfgJson = JSON.stringify(cfg);
    if (cfgJson !== lastConfigJsonRef.current) {
      lastConfigJsonRef.current = cfgJson;
      useTuiStore.getState().setDesktopConfig(cfg);
    }
  }, []);

  const applyBindingSnapshot = useCallback((binding: BindingSnapshot | null | undefined) => {
    if (!binding) return;
    lastBindingRootRef.current = binding.root ?? null;
    const bindJson = JSON.stringify(binding);
    if (bindJson !== lastBindingJsonRef.current) {
      lastBindingJsonRef.current = bindJson;
      useTuiStore.getState().setBinding(binding);
    }
  }, []);

  const syncFromHost = useCallback(
    async (silent = false): Promise<void> => {
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        if (!silent) syncPendingSilentRef.current = false;
        await syncInFlightRef.current;
        return;
      }

      const run = (async () => {
        let curSilent = silent;
        while (mountedRef.current) {
          syncEpochRef.current += 1;
          const store = useTuiStore.getState();
          if (!curSilent && !store.refreshing) store.setRefreshing(true);
          try {
            const res = await host.refreshSnapshot();
            if (!mountedRef.current) break;
            if (res.snapshot) {
              const snapFingerprint = computeSnapshotFingerprint(res.snapshot);
              if (snapFingerprint !== lastSnapshotFingerprintRef.current) {
                lastSnapshotFingerprintRef.current = snapFingerprint;
                store.setSnapshot(res.snapshot);
              }
            }
            applyBindingSnapshot(res.binding);
            applyConfigSnapshot(res.config);
            lastConfigProblemKeyRef.current = notifyConfigProblemOnce(
              res.config, res.binding, lastConfigProblemKeyRef.current, store.preferences.language, store.notify,
            );
            if (store.lastError !== res.error) {
              store.setLastError(res.error);
            }
          } catch (err) {
            if (!mountedRef.current) break;
            store.setLastError(formatRuntimeError(err));
          } finally {
            if (mountedRef.current) {
              const latest = useTuiStore.getState();
              if (latest.loading) latest.setLoading(false);
              if (latest.refreshing) latest.setRefreshing(false);
            }
          }

          if (!mountedRef.current || !syncPendingRef.current) break;
          syncPendingRef.current = false;
          curSilent = syncPendingSilentRef.current;
          syncPendingSilentRef.current = true;
        }
      })();

      syncInFlightRef.current = run;
      try {
        await run;
      } finally {
        syncInFlightRef.current = null;
      }
    },
    [applyBindingSnapshot, applyConfigSnapshot, host],
  );

  // Lightweight sync for non-library config events:
  // refreshes desktopConfig + binding + snapshot.modelReady without firing a redundant snapshot RPC
  // unless libraryRoot/binding.root changed. Serialized against syncFromHost so late snapshot responses
  // never clobber newer binding/config updates.
  const syncBindingAndConfig = useCallback(async (): Promise<void> => {
    if (lightSyncInFlightRef.current) {
      lightSyncPendingRef.current = true;
      await lightSyncInFlightRef.current;
      return;
    }

    const run = (async () => {
      while (mountedRef.current) {
        try {
          while (syncInFlightRef.current) {
            await syncInFlightRef.current;
            if (!mountedRef.current) return;
          }

          const prevLibraryRoot = lastLibraryRootRef.current;
          const cfg = host.getConfig();
          const nextLibraryRoot = cfg ? (cfg.libraryRoot ?? null) : undefined;
          if (prevLibraryRoot !== undefined && nextLibraryRoot !== undefined && nextLibraryRoot !== prevLibraryRoot) {
            await syncFromHost(true);
            if (!mountedRef.current) return;
          } else {
            applyConfigSnapshot(cfg);

            const epoch = syncEpochRef.current;
            const bindingRes = typeof host.call === 'function' ? await host.call<BindingSnapshot>('binding.get', {}) : null;
            if (!mountedRef.current) return;
            if (syncEpochRef.current !== epoch) {
              if (!lightSyncPendingRef.current) break;
              lightSyncPendingRef.current = false;
              continue;
            }

            const nextBinding = bindingRes?.ok && bindingRes.value ? bindingRes.value : null;
            const prevBindingRoot = lastBindingRootRef.current;
            const nextBindingRoot = nextBinding ? (nextBinding.root ?? null) : undefined;
            if (prevBindingRoot !== undefined && nextBindingRoot !== undefined && nextBindingRoot !== prevBindingRoot) {
              await syncFromHost(true);
              if (!mountedRef.current) return;
            } else {
              applyBindingSnapshot(nextBinding);

              const store = useTuiStore.getState();
              const resolvedReady = cfg?.effective?.ready ?? nextBinding?.modelStatus?.ready;
              const curSnap = store.snapshot;
              if (curSnap && typeof resolvedReady === 'boolean' && curSnap.modelReady !== resolvedReady) {
                const nextSnap = { ...curSnap, modelReady: resolvedReady };
                lastSnapshotFingerprintRef.current = computeSnapshotFingerprint(nextSnap);
                store.setSnapshot(nextSnap);
              }
              lastConfigProblemKeyRef.current = notifyConfigProblemOnce(
                cfg ?? store.desktopConfig,
                nextBinding ?? store.binding,
                lastConfigProblemKeyRef.current,
                store.preferences.language,
                store.notify,
              );
            }
          }
        } catch (err) {
          if (mountedRef.current) {
            useTuiStore.getState().setLastError(formatRuntimeError(err));
          }
        }

        if (!mountedRef.current || !lightSyncPendingRef.current) break;
        lightSyncPendingRef.current = false;
      }
    })();

    lightSyncInFlightRef.current = run;
    try {
      await run;
    } finally {
      lightSyncInFlightRef.current = null;
      lightSyncPendingRef.current = false;
    }
  }, [applyBindingSnapshot, applyConfigSnapshot, host, syncFromHost]);

  // Initial preferences, CLI overrides, snapshot bootstrap, and live event subscription
  useEffect(() => {
    let alive = true;
    mountedRef.current = true;

    // Apply `initialPage` synchronously before async preference reads so user navigation
    // performed during startup (e.g. `,` to Settings) is never clobbered when disk I/O settles.
    if (initialPage) {
      const store = useTuiStore.getState();
      if (store.page !== initialPage) {
        store.navigate(initialPage);
      }
    }

    const bootLang: UiLanguage = initialLanguage ?? useTuiStore.getState().preferences.language;
    if (initialLanguage) host.setLanguage(initialLanguage);

    const boot = async () => {
      const location = { env: { DSH_HOME: host.dshHome } };
      const initialSync = syncFromHost(false);
      let loadedLang: UiLanguage | null = null;
      const prefsTask = (async () => {
        try {
          const [savedPrefs, savedUsage] = await Promise.all([
            loadTuiPrefsModule().then((m) => m.loadTuiPreferences(location)),
            loadTuiUsageModule()
              .then((m) => m.loadTuiUsage(location))
              .catch((): TuiUsageData => ({})),
          ]);
          if (!alive) return;
          const merged = {
            ...savedPrefs,
            ...(savedUsage.assistantChipStats ? { assistantCommandStats: savedUsage.assistantChipStats } : {}),
            ...(savedUsage.lastPracticeContext ? { lastPracticeContext: savedUsage.lastPracticeContext } : {}),
            ...(initialTheme ? { theme: initialTheme } : {}),
            ...(initialLanguage ? { language: initialLanguage } : {}),
            ...(initialAsciiMode !== undefined ? { asciiMode: initialAsciiMode } : {}),
          };
          useTuiStore.getState().setPreferences(merged);
          host.setLanguage(merged.language);
          loadedLang = merged.language;
        } catch {
          // Fallback to defaults if prefs read fails
        }
      })();

      await Promise.all([prefsTask, initialSync]);
      if (!alive) return;

      if (loadedLang && loadedLang !== bootLang) {
        applyConfigSnapshot(host.getConfig());
        await syncFromHost(true);
        if (!alive) return;
      }

      // Refresh config pill once background agy CLI auto-probe settles
      host.autoProbe
        .then((probe) => {
          if (!alive) return;
          const cfg = host.getConfig();
          if (cfg) useTuiStore.getState().setDesktopConfig(cfg);
          if (probe.outcome === 'agy-selected' && probe.agy) {
            const curLang = useTuiStore.getState().preferences.language;
            useTuiStore
              .getState()
              .notify(
                t(
                  curLang,
                  `已自动启用主模型：agy CLI (${probe.agy.model})`,
                  `Auto-enabled primary model: agy CLI (${probe.agy.model})`,
                ),
                'success',
              );
          }
        })
        .catch(() => {});
    };

    void boot();

    const unsubscribe = host.subscribeEvents((event) => {
      if (!alive) return;
      // Matches TUI_CONFIG_CHANGED_EVENT in host/tui-host.ts without statically pulling tui-host/desktop-deps/presets into App.mjs.
      if (event.type === 'tui:config-changed') {
        if (event.reason === 'binding.set' || event.reason === 'desktop.library.confirm') {
          void syncFromHost(true);
        } else {
          void syncBindingAndConfig();
        }
        return;
      }
      void syncFromHost(true);
    });

    return () => {
      alive = false;
      mountedRef.current = false;
      syncPendingRef.current = false;
      lightSyncPendingRef.current = false;
      unsubscribe();
    };
  }, [applyConfigSnapshot, host, initialAsciiMode, initialLanguage, initialPage, initialTheme, syncBindingAndConfig, syncFromHost]);

  const shellActions = useMemo<Partial<ShellActions>>(() => {
    const syncRefresh = async () => {
      await syncFromHost(false);
    };
    const base = createDefaultShellActions(host, () => onExit?.(), syncRefresh);
    return {
      ...base,
      refresh: syncRefresh,
      cycleTheme: () => {
        const cur = useTuiStore.getState().preferences.theme;
        const next = nextThemeId(cur);
        useTuiStore.getState().setTheme(next);
        saveTuiPreferencesLazy({ theme: next }, { env: { DSH_HOME: host.dshHome } });
        const l = useTuiStore.getState().preferences.language;
        useTuiStore.getState().notify(t(l, `主题已切换：${next}`, `Theme: ${next}`), 'info');
      },
      toggleLanguage: () => {
        const cur = useTuiStore.getState().preferences.language;
        const next: UiLanguage = cur === 'zh' ? 'en' : 'zh';
        useTuiStore.getState().setLanguage(next);
        host.setLanguage(next);
        saveTuiPreferencesLazy({ language: next }, { env: { DSH_HOME: host.dshHome } });
        useTuiStore.getState().notify(next === 'en' ? 'Language: English' : '界面语言：简体中文', 'info');
      },
      quit: () => {
        onExit?.();
      },
    };
  }, [host, onExit, syncFromHost]);

  const extraCommands = useMemo<CommandPaletteItem[]>(() => {
    const curLang = lang;
    return [
      {
        id: 'cmd:toggle-math',
        label: t(curLang, '切换 LaTeX / Unicode 数学公式渲染', 'Toggle LaTeX / Unicode Math Rendering'),
        category: t(curLang, '外观', 'View'),
        keywords: ['math', 'latex', 'unicode', 'formula', '公式'],
        action: () => {
          const prev = useTuiStore.getState().preferences.mathUnicode;
          const next = !prev;
          useTuiStore.getState().setPreferences({ mathUnicode: next });
          saveTuiPreferencesLazy({ mathUnicode: next }, { env: { DSH_HOME: host.dshHome } });
          useTuiStore
            .getState()
            .notify(
              t(curLang, next ? '已开启 Unicode 数学公式渲染' : '已切换为原始 LaTeX 显示', next ? 'Unicode Math enabled' : 'Raw LaTeX mode'),
              'info',
            );
        },
      },
      {
        id: 'cmd:rescan-models',
        label: t(curLang, '重新扫描 agy / codex 本地模型', 'Re-scan Local agy / codex Providers'),
        category: t(curLang, '模型', 'Model'),
        keywords: ['agy', 'codex', 'scan', 'model', '模型', '扫描'],
        action: async () => {
          const ell = useTuiStore.getState().preferences.asciiMode ? '...' : '…';
          useTuiStore.getState().notify(t(curLang, `正在扫描本地模型 CLI${ell}`, `Scanning local CLI providers${ell}`), 'info');
          const providers = await host.rescanProviders(true);
          const cfg = host.getConfig();
          if (cfg) useTuiStore.getState().setDesktopConfig(cfg);
          const agy = providers.find((p) => p.id === 'agy');
          useTuiStore
            .getState()
            .notify(
              agy?.ready
                ? t(curLang, `agy CLI 就绪 (${agy.models?.length ?? 0} 个模型)`, `agy CLI ready (${agy.models?.length ?? 0} models)`)
                : t(curLang, '扫描完成，请前往设置查看详情', 'Scan complete — check Settings'),
              agy?.ready ? 'success' : 'warning',
            );
        },
      },
      {
        id: 'cmd:launchpad',
        label: t(curLang, '打开欢迎页 / 快速引导 (Launchpad)', 'Open Welcome Launchpad'),
        category: t(curLang, '导航', 'Navigation'),
        keywords: ['launchpad', 'welcome', 'home', '欢迎', '引导'],
        action: () => {
          useTuiStore.getState().setShowLaunchpad(true);
        },
      },
    ];
  }, [host, lang]);

  const renderPage = useCallback(
    (page: PageId, viewProps: ViewProps) => {
      const content = (() => {
        switch (page) {
          case 'library':
            return <LibraryView {...viewProps} />;
          case 'review':
            return <ReviewView {...viewProps} />;
          case 'sources':
            return <SourcesView {...viewProps} />;
          case 'generate':
            return <GenerateView {...viewProps} />;
          case 'wrongbook':
            return <WrongBookView {...viewProps} />;
          case 'exam':
            return <ExamView {...viewProps} />;
          case 'dashboard':
            return <DashboardView {...viewProps} />;
          case 'book':
            return <BookView {...viewProps} />;
          case 'skeleton':
            return <SkeletonView {...viewProps} />;
          case 'examcoach':
            return <ExamCoachView {...viewProps} />;
          case 'examprep':
            return <ExamPrepView {...viewProps} />;
          case 'notes':
            return <NotesView {...viewProps} />;
          case 'board':
            return <BoardView {...viewProps} />;
          case 'tasks':
            return <TasksView {...viewProps} />;
          case 'audio':
            return <AudioView {...viewProps} />;
          case 'settings':
            return <SettingsView {...viewProps} />;
          default:
            return <LibraryView {...viewProps} />;
        }
      })();

      return (
        <ViewErrorBoundary
          page={page}
          lang={lang}
          isActive={viewProps.isActive}
          onReset={() => void syncFromHost(false)}
          onGoLibrary={() => useTuiStore.getState().navigate('library')}
        >
          <Suspense fallback={<LazyFallback lang={lang} />}>{content}</Suspense>
        </ViewErrorBoundary>
      );
    },
    [lang, syncFromHost],
  );

  return (
    <AppShell
      host={host}
      renderPage={renderPage}
      actions={shellActions}
      extraCommands={extraCommands}
      autoLaunchpad={autoLaunchpad}
      renderVoicePack={(props) => (
        <Suspense fallback={null}>
          <VoicePackModal {...props} host={host} />
        </Suspense>
      )}
    />
  );
}
