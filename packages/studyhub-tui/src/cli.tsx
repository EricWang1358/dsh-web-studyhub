/**
 * StudyHub TUI CLI entrypoint.
 * - Handles `--help` / `--version` / `--doctor` / `--stats` / `--export` / `--search` fast-paths before importing Ink/React/Host (<150ms).
 * - Renders `ShellBootFrame` IMMEDIATELY while `createTuiHost` initializes StudyRuntime
 *   in parallel, slashing perceived Time-To-First-Frame by >60%.
 * - Supports both Linux bash and Windows PowerShell / Windows Terminal (including `--ascii`).
 */
import {
  cliHelpText,
  parseCliArgs,
  resolveColorCapability,
  shouldAutoAscii,
  shouldEnableMouse,
  shouldRequireAltClick,
} from './cli-args.js';
import {
  createStoreProcessErrorGuardOptions,
  formatFatalExitMessage,
  installTuiProcessErrorGuards,
} from './runtime-errors.js';
import { startParallelBoot } from './cli-boot.js';

const PKG_VERSION = '1.0.0';

async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.error) {
    process.stderr.write(`Error: ${parsed.error}\n\n${cliHelpText(PKG_VERSION)}\n`);
    process.exit(2);
  }

  if (parsed.help) {
    process.stdout.write(`${cliHelpText(PKG_VERSION)}\n`);
    return;
  }

  if (parsed.version) {
    process.stdout.write(`studyhub-tui ${PKG_VERSION}\n`);
    return;
  }

  if (parsed.doctor || parsed.stats || parsed.due || parsed.board || parsed.exportBackup || parsed.searchQuery !== undefined) {
    const cmds = await import('./cli-commands.js');
    if (parsed.doctor) {
      await cmds.runDoctorFastPath(parsed, PKG_VERSION);
      return;
    }
    if (parsed.stats) {
      await cmds.runStatsFastPath(parsed, PKG_VERSION);
      return;
    }
    if (parsed.due) {
      await cmds.runDueFastPath(parsed, PKG_VERSION);
      return;
    }
    if (parsed.board) {
      await cmds.runBoardFastPath(parsed, PKG_VERSION);
      return;
    }
    if (parsed.exportBackup) {
      await cmds.runExportFastPath(parsed, PKG_VERSION);
      return;
    }
    await cmds.runSearchFastPath(parsed, PKG_VERSION);
    return;
  }

  const resolvedAscii = parsed.asciiMode ?? (shouldAutoAscii(process.env) ? true : undefined);
  const resolvedMouse = parsed.mouse ?? shouldEnableMouse(process.env);
  const resolvedMouseAlt = parsed.mouseAltClickOnly ?? shouldRequireAltClick(process.env);
  const colorCap = resolveColorCapability(process.env, { isTTY: Boolean(process.stdout.isTTY) });
  if (colorCap.level === 0) {
    process.env.FORCE_COLOR = '0';
  }

  type TuiHostType = Awaited<ReturnType<typeof import('./host/tui-host.js').createTuiHost>>;
  type TerminalSessionType = import('./terminal.js').TerminalSession;

  let terminal: TerminalSessionType | null = null;
  let instance: import('ink').Instance | null = null;
  let cleaningUp = false;
  let cleanupPromise: Promise<void> | null = null;
  let detachBootBuffer = () => {};
  let cancelBoot: (() => Promise<void>) | null = null;

  const cleanup = (): Promise<void> => {
    if (cleanupPromise) return cleanupPromise;
    cleaningUp = true;
    cleanupPromise = (async () => {
      detachBootBuffer();
      try {
        instance?.unmount();
      } catch {
        // Ignore unmount errors
      }
      terminal?.restore();
      await cancelBoot?.();
    })();
    return cleanupPromise;
  };

  const onSignal = () => {
    void cleanup().finally(() => process.exit(0));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  // Kick off host + App loading IMMEDIATELY in parallel with React + Ink + shell UI imports.
  const boot = startParallelBoot({
    loadUi: () =>
      Promise.all([
        import('react'),
        import('ink'),
        import('./terminal.js'),
        import('./shell/ShellBootFrame.js'),
        import('./RootErrorBoundary.js'),
        import('./state/store.js'),
        import('./theme/tokens.js'),
        import('./components/mouse.js'),
      ]),
    loadHost: async () => {
      const [{ createTuiHost }, { StudyHubTuiApp }] = await Promise.all([
        import('./host/tui-host.js'),
        import('./App.js'),
      ]);
      if (cleaningUp) return null;
      const host = await createTuiHost({
        libraryRoot: parsed.libraryRoot,
        language: parsed.language,
        skipAutoProbe: parsed.skipAutoProbe,
      });
      return { host, StudyHubTuiApp };
    },
    isCancelled: () => cleaningUp,
  });
  cancelBoot = boot.cancel;

  let processGuards: ReturnType<typeof installTuiProcessErrorGuards> | null = null;

  try {
    const [
      React,
      { render, useInput },
      { enterTerminalSession },
      { ShellBootFrame },
      { RootErrorBoundary, StartupFailureBanner },
      { useTuiStore },
      { setColorLevel },
      { setMouseAltClickOnly },
    ] = await boot.uiPromise;

    if (cleaningUp) {
      return;
    }

    setColorLevel(colorCap.level);
    setMouseAltClickOnly(resolvedMouseAlt);

    if (parsed.theme) useTuiStore.getState().setTheme(parsed.theme);
    if (parsed.language) useTuiStore.getState().setLanguage(parsed.language);
    if (resolvedAscii !== undefined) useTuiStore.getState().setPreferences({ asciiMode: resolvedAscii });

    terminal = enterTerminalSession({ altScreen: parsed.altScreen, mouse: resolvedMouse });

    const MAX_BOOT_BUFFER_BYTES = 64;
    const bootChunks: Buffer[] = [];
    let bootBytes = 0;
    let bootAttached = false;

    const stripBootNoise = (raw: string): string =>
      raw
        .replace(/\x1b\[<\d+;\d+;\d+[Mm]/g, '')
        .replace(/\x1b\[M[\s\S]{3}/g, '')
        .replace(/\x1b\[[IO]/g, '')
        .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\|\x9c)/g, '')
        .replace(/\x1b\[\?\d+(?:;\d+)*[uc]/g, '')
        .replace(/\x1b\[>[\d;]*c/g, '')
        .replace(/\x1b\[\d+;\d+R/g, '')
        .replace(/\x1b\[\?\d+(?:;\d+)*\$y/g, '');

    const onBootData = (chunk: Buffer | string) => {
      if (bootBytes >= MAX_BOOT_BUFFER_BYTES) return;
      const raw = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (raw.includes('\x03')) {
        onSignal();
        return;
      }
      const filtered = stripBootNoise(raw);
      if (!filtered) return;
      const buf = Buffer.from(filtered, 'utf8');
      const remaining = MAX_BOOT_BUFFER_BYTES - bootBytes;
      const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
      if (slice.length > 0) {
        bootChunks.push(slice);
        bootBytes += slice.length;
      }
    };

    detachBootBuffer = () => {
      if (!bootAttached) return;
      bootAttached = false;
      process.stdin.off('data', onBootData);
      process.stdin.pause();
    };

    processGuards = installTuiProcessErrorGuards(
      createStoreProcessErrorGuardOptions({
        getStore: () => useTuiStore.getState(),
        onUncaughtException: () => cleanup(),
      }),
    );

    if (process.stdin.isTTY) {
      try {
        process.stdin.setRawMode?.(true);
        process.stdin.on('data', onBootData);
        bootAttached = true;
      } catch {
        // Ignore if stdin cannot enter raw mode during boot
      }
    }

    const { bootPromise } = boot;

    function BootstrapRoot() {
      const [ready, setReady] = React.useState<{
        host: TuiHostType;
        StudyHubTuiApp: typeof import('./App.js').StudyHubTuiApp;
      } | null>(null);
      const [bootError, setBootError] = React.useState<{ hasError: boolean; reason: unknown }>({
        hasError: false,
        reason: null,
      });

      React.useEffect(() => {
        let alive = true;
        bootPromise.then(
          (res) => {
            if (!alive) return;
            detachBootBuffer();
            if (res) setReady(res);
          },
          (err) => {
            if (!alive) return;
            detachBootBuffer();
            setBootError({ hasError: true, reason: err });
          },
        );
        return () => {
          alive = false;
        };
      }, []);

      React.useEffect(() => {
        if (!ready || bootChunks.length === 0) return undefined;
        const buffered = Buffer.concat(bootChunks.splice(0, bootChunks.length));
        bootBytes = 0;
        const timer = setImmediate(() => {
          if (cleaningUp || buffered.length === 0) return;
          try {
            process.stdin.unshift(buffered);
          } catch {
            // Ignore replay errors if stdin closed
          }
        });
        return () => clearImmediate(timer);
      }, [ready]);

      useInput(
        (input, key) => {
          if (key.ctrl && input === 'c') {
            onSignal();
          }
        },
        { isActive: !ready || bootError.hasError },
      );

      if (bootError.hasError) {
        return React.createElement(StartupFailureBanner, {
          reason: bootError.reason,
          lang: parsed.language,
          asciiMode: resolvedAscii,
        });
      }

      if (!ready) {
        return React.createElement(ShellBootFrame, {
          label: parsed.language === 'en' ? 'Starting StudyHub runtime…' : '正在初始化 StudyHub 学习引擎…',
        });
      }

      return React.createElement(ready.StudyHubTuiApp, {
        host: ready.host,
        initialPage: parsed.initialPage,
        initialTheme: parsed.theme,
        initialLanguage: parsed.language,
        initialAsciiMode: resolvedAscii,
        autoLaunchpad: parsed.autoLaunchpad,
        onExit: () => {
          instance?.unmount();
        },
      });
    }

    const rendered = render(
      React.createElement(
        RootErrorBoundary,
        {
          lang: parsed.language,
          asciiMode: resolvedAscii,
          onExit: onSignal,
        },
        React.createElement(BootstrapRoot),
      ),
      {
        exitOnCtrlC: false,
        patchConsole: true,
      },
    );
    instance = rendered;
    await rendered.waitUntilExit();
  } finally {
    processGuards?.dispose();
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
}

main().catch((err) => {
  try {
    process.stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  } catch {
    // Ignore
  }
  process.stderr.write(formatFatalExitMessage(err));
  process.exit(1);
});
