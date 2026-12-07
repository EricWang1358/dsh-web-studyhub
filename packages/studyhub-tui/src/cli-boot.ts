/**
 * Parallel cold-boot coordinator for StudyHub TUI CLI.
 * Overlaps UI/Ink/React module loading with host/App module loading and `createTuiHost`
 * initialization, while guaranteeing zero unhandled rejections and leak-free host disposal
 * on early cancellation, UI import failure, or signals during startup.
 */

export interface DisposableHost {
  dispose: () => Promise<void>;
}

export interface HostBundle<THost extends DisposableHost, TApp> {
  host: THost;
  StudyHubTuiApp: TApp;
}

export interface ParallelBootOptions<TUi, THost extends DisposableHost, TApp> {
  loadUi: () => Promise<TUi>;
  loadHost: () => Promise<HostBundle<THost, TApp> | null>;
  isCancelled?: () => boolean;
  onHostReady?: (host: THost) => void;
}

export interface ParallelBootHandle<TUi, THost extends DisposableHost, TApp> {
  uiPromise: Promise<TUi>;
  bootPromise: Promise<HostBundle<THost, TApp> | null>;
  cancel: () => Promise<void>;
}

export function startParallelBoot<TUi, THost extends DisposableHost, TApp>(
  options: ParallelBootOptions<TUi, THost, TApp>,
): ParallelBootHandle<TUi, THost, TApp> {
  let cancelled = false;
  let activeHost: THost | null = null;
  let cancelPromise: Promise<void> | null = null;
  const isCancelled = (): boolean => cancelled || Boolean(options.isCancelled?.());

  // Start both loaders synchronously in the same tick so dynamic imports & host init overlap.
  const uiPromise = (async () => options.loadUi())();
  const rawHostPromise = (async () => options.loadHost())();

  const bootPromise: Promise<HostBundle<THost, TApp> | null> = rawHostPromise.then(async (bundle) => {
    if (!bundle) return null;
    if (isCancelled()) {
      await bundle.host.dispose().catch(() => {});
      return null;
    }
    activeHost = bundle.host;
    options.onHostReady?.(bundle.host);
    if (isCancelled()) {
      activeHost = null;
      await bundle.host.dispose().catch(() => {});
      return null;
    }
    return bundle;
  });

  // Prevent Node unhandledRejection if UI fails first, process exits early, or boot rejects before effect attaches.
  bootPromise.catch(() => {});

  const disposeActiveHost = async (): Promise<void> => {
    if (!activeHost) return;
    const host = activeHost;
    activeHost = null;
    await host.dispose().catch(() => {});
  };

  const cancel = (): Promise<void> => {
    if (cancelPromise) return cancelPromise;
    cancelled = true;
    cancelPromise = (async () => {
      if (activeHost) {
        await disposeActiveHost();
        return;
      }
      await bootPromise.catch(() => {});
      await disposeActiveHost();
    })();
    return cancelPromise;
  };

  // Ensure any in-flight or resolved host is disposed before propagating a UI load error.
  const guardedUiPromise = uiPromise.catch(async (err) => {
    await cancel();
    throw err;
  });
  guardedUiPromise.catch(() => {});

  return {
    uiPromise: guardedUiPromise,
    bootPromise,
    cancel,
  };
}
