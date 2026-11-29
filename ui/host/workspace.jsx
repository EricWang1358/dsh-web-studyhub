import StudyBoundary from "./StudyBoundary.jsx";
import { Button, Dialog, InlineMessage } from "../components/index.js";
import { getUiLanguage, ui, uiFormat } from "../i18n.js";
// ui/host.jsx awaits this inside its lazy workspace loader: an English interface renders only once its catalogue is loaded.
export { uiLanguageReady } from "../i18n.js";
import { browserStorage } from "../storage.js";
import React from "react";
import App from "../App.jsx";
import css from "../styles.js";
import themesCss from "../appearance-themes.css";
import craftCss from "../appearance-craft.css";
import minimalCss from "../appearance-minimal.css";
import accentCss from "../accent.css";
import bridgeCss from "../panel-bridge.css";
import audioDashboardCss from '../audio-dashboard.css';
import hostCss from './studyhub.css';
import { createLibraryEventWaitSubscription, createStudyCall } from "../transport.js";
import { sessionFileAddress } from '../document-preview/selection.js';
import { canOpenBackgroundAgent, openBackgroundAgent } from './open-agent.js';
import { createPoller } from "../use-polling.js";
import { NoSessionNotice, StudyHubGlyph } from './studyhub-page.jsx';
import { useSeatAppearance } from "../use-appearance.js";
import { attachToComposer, canAttachToComposer, fillComposer, noteInComposer } from './composer-draft.js';
import { createIntentGuard } from './intent-sequence.js';
// The top-level DSH page (root `main` panel) and its sidebar entry share one key.
export const STUDYHUB_PANEL = "studyhub";
const PAGE_SLOT = "study-workspace.page";
const WELCOME_KEY = "studyhub.welcomed.v1";
const STUDYHUB_PACKAGE = "@ericwang1358/dsh-daily-flashcard";
/* Plan contract C3: what this host can do, read by the shared UI instead of
   probing for host callbacks. The DSH plugin can hand a prompt to the session's
   composer; background agent tasks and a landing shell are not wired yet. */
const PLUGIN_CAPABILITIES = Object.freeze({ edition: "plugin", chat: true, agentTasks: false, landing: false });
// A run handed from the main view to the right sidebar (session id → run id).
const handoff = new Map(),
  handoffListeners = new Set();
const studyReferences = new Map(),
  studyReferenceListeners = new Set();
// 在右栏打开 waits until the sidebar seat has opened the run it was handed (session id → { runId, settle }).
const handoffWaits = new Map();
const HANDOFF_WAIT_MS = 6000, HANDOFF_RETRY_MS = 250;
// Why a run could not be moved when the page that asked is gone (session id → sentence): the top-level page shows it when it is back.
const handoffNotes = new Map();
const knownSessions = new Map(),
  candidates = new Map(),
  candidateListeners = new Set();
const guidedSessions = new Map(),
  guidedSessionListeners = new Set();
// Across every poller of this page: an intent that arrives after a newer one was shown is dropped (#537).
const panelIntents = createIntentGuard();
const workspaceHosts = new WeakMap();
function deliverGuidedStudy(sessionId, sessionIntent) {
  studyReferences.delete(sessionId);
  handoff.delete(sessionId);
  guidedSessions.set(sessionId, sessionIntent);
  guidedSessionListeners.forEach((fn) => fn(sessionId));
}
function deliverRun(sessionId, runId) {
  studyReferences.delete(sessionId);
  handoff.set(sessionId, runId);
  handoffListeners.forEach((fn) => fn(sessionId));
}
/** Resolves when the sidebar seat has opened `runId`; rejects with its reason, or when no seat took it in time (the handoff is then taken back). */
function awaitHandoff(sessionId, runId) {
  return new Promise((resolve, reject) => {
    let timer;
    const settle = (failure) => {
      clearTimeout(timer);
      if (handoffWaits.get(sessionId)?.runId === runId) handoffWaits.delete(sessionId);
      if (!failure) { resolve(); return; }
      // Told it did not move: a sidebar that opens later must not find the run waiting for it.
      if (handoff.get(sessionId) === runId) handoff.delete(sessionId);
      reject(failure);
    };
    timer = setTimeout(() => settle(new Error(ui("右栏没有接收这道题，可以再点一次。"))), HANDOFF_WAIT_MS);
    handoffWaits.set(sessionId, { runId, settle });
  });
}
const settleHandoff = (sessionId, runId, failure) => {
  const wait = handoffWaits.get(sessionId);
  if (wait?.runId === runId) wait.settle(failure);
};
function deliverStudyReference(sessionId, studyRef) {
  handoff.delete(sessionId);
  studyReferences.set(sessionId, studyRef);
  studyReferenceListeners.forEach((fn) => fn(sessionId));
}
function deliverCandidates(sessionId, intent) {
  candidates.set(sessionId, intent);
  candidateListeners.forEach((fn) => fn(sessionId));
}
function takeDelivery(values, listeners, sessionId, listener) {
  const take = () => {
    const value = values.get(sessionId);
    values.delete(sessionId);
    if (value) listener(value);
  };
  take();
  const update = target => target === sessionId && setTimeout(take);
  listeners.add(update);
  return () => listeners.delete(update);
}
/** Read an optional host snapshot store; absent stores read as undefined. */
function useHostStore(store) {
  const subscribe = React.useCallback(
      (fn) => (store ? store.subscribe(fn) : () => {}),
      [store],
    ),
    read = React.useCallback(() => store?.getSnapshot(), [store]);
  return React.useSyncExternalStore(subscribe, read, read);
}

/** Install StudyHub's stylesheets and conversation poller once per host context, returning its seat components and card opener. */
export function createWorkspaceHost(ctx, { effect = (fn, label) => ctx.effect(fn, label) } = {}) {
  const existing = workspaceHosts.get(ctx);
  if (existing) return existing;
  const makeCall = sessionId => {
    const call = createStudyCall({ rpc: { call: (...args) => {
      const connection = ctx.get('connection');
      if (!connection?.rpc) throw new Error('Study connection is unavailable');
      return connection.rpc.call(...args);
    } } }, sessionId);
    return (action, args = {}) => call(action, { ...args, uiLanguage: getUiLanguage() });
  };
  const openCard = async (sessionId, link) => {
    const run = await makeCall(sessionId)('review.start', { mode: 'path', fresh: true,
      scope: [{ deckId: link.deckId, cardId: link.cardId }] });
    deliverRun(sessionId, run.id); ctx.get('sidebarRight')?.openTab('study-workspace');
  };
  effect(() => {
    const el = document.createElement("style");
    el.textContent = css + "\n" + accentCss + "\n" + themesCss + "\n" + craftCss + "\n" + minimalCss + "\n" + bridgeCss + '\n' + audioDashboardCss + '\n' + hostCss;
    document.head.appendChild(el);
    return () => el.remove();
  }, "study styles");
  // A Study seat may unmount when the learner returns to chat. Remember its
  // session transport so a later conversation command can open the sidebar.
  effect(() => {
    let polling = false;
    const poll = async () => {
      if (polling || !ctx.get("sidebarRight")?.openTab) return;
      polling = true;
      try {
        for (const [sessionId, call] of knownSessions) {
          let pending;
          try { pending = await call("panel.intent.next"); } catch { continue; }
          const intent = pending?.intent;
          if (!intent) continue;
          // Not acknowledged either: the conversation is told only what the panel did show.
          if (!panelIntents.accept(sessionId, intent)) continue;
          if (intent.type === "run") deliverRun(sessionId, intent.runId);
          if (intent.type === "studyRef") deliverStudyReference(sessionId, intent.studyRef);
          if (intent.type === "candidates") deliverCandidates(sessionId, intent);
          if (intent.type === "guidedStudy" || intent.type === "guided_study" || intent.type === "session") deliverGuidedStudy(sessionId, intent);
          ctx.get("sidebarRight")?.openTab("study-workspace");
          if (intent.intentId) {
            call("panel.ack", { intentId: intent.intentId, status: "displayed", runId: intent.runId || null }).catch(() => {});
          }
        }
      } finally { polling = false; }
    };
    const poller = createPoller({ run: poll, intervalMs: 1800 });
    poller.start();
    return () => poller.stop();
  }, "study conversation panel bridge");
  /** One shared App per placement: the conversation tab ("main"), the right sidebar, or the top-level page. */
  function Seat(props) {
    const { sessionId, openView } = props;
    const placement = props.placement || "main";
    // The seat wears the motion and contrast choices too, for the note and the dialog beside the app (ui/appearance-prefs.js seatAttrs).
    const seatLook = useSeatAppearance();
    const call = React.useMemo(
      () =>
        createStudyCall(
          {
            rpc: {
              call: (...args) => {
                const c = ctx.get("connection");
                if (!c?.rpc) throw new Error("Study connection is unavailable");
                return c.rpc.call(...args);
              },
            },
          },
          sessionId,
        ),
      [sessionId],
    );
    const visibleSequence = React.useRef(0);
    React.useEffect(() => {
      if (!sessionId) return;
      knownSessions.set(sessionId, call);
      if (knownSessions.size > 8) knownSessions.delete(knownSessions.keys().next().value);
    }, [sessionId, call]);
    // The reason a 在右栏打开 from this page failed, shown once when the page is back (the page was covered by then).
    const [movedNote, setMovedNote] = React.useState(() => {
      const note = placement === "page" ? handoffNotes.get(sessionId) : undefined;
      handoffNotes.delete(sessionId);
      return note || "";
    });
    const [candidateIntent, setCandidateIntent] = React.useState(() => candidates.get(sessionId) || null);
    const [candidateError, setCandidateError] = React.useState("");
    React.useEffect(() => {
      const update = (target) => { if (target === sessionId) setCandidateIntent(candidates.get(sessionId) || null); };
      candidateListeners.add(update);
      update(sessionId);
      return () => candidateListeners.delete(update);
    }, [sessionId]);
    const chooseCandidate = async (item) => {
      try {
        const run = await call("review.start", { mode: "path", fresh: true,
          scope: [{ deckId: item.deckId, cardId: item.cardId }],
          ...(candidateIntent.returnTo ? { returnTo: candidateIntent.returnTo } : {}) });
        setCandidateError("");
        deliverCandidates(sessionId, null);
        deliverRun(sessionId, run.id);
      } catch (error) { setCandidateError(error.message); }
    };
    const models = ctx.get("modelDirectories");
    const catalog = useHostStore(models?.catalog?.store);
    const directory = React.useMemo(() => {
      try {
        return sessionId
          ? models?.directoryFor(sessionId)?.store
          : undefined;
      } catch {
        return undefined;
      }
    }, [models, sessionId]);
    const current = useHostStore(directory);
    const modelGroups = catalog?.value?.groups;
    const sessionModel = current?.current || catalog?.value?.default;
    const hasOpenView = typeof openView === "function";
    const latestSeatRef = React.useRef({ openView, sessionModel });
    latestSeatRef.current = { openView, sessionModel };
    React.useEffect(() => {
      if (!modelGroups?.length) models?.catalog?.load?.().catch(() => {});
    }, [models, modelGroups?.length]);
    const workspace = ctx.get("uiWorkspace");
    const subscribeLibraryEvents = React.useMemo(
      () => createLibraryEventWaitSubscription(call),
      [call],
    );
    const host = React.useMemo(
      () => {
        // The conversation tab switches views; the top-level page reveals the Conversation panel.
        const showChat = placement === "page"
          ? () => ctx.get("layout")?.selectPanel(null)
          : () => latestSeatRef.current.openView?.("chat", "");
        return {
        warmKey: sessionId || "",
        placement,
        capabilities: PLUGIN_CAPABILITIES,
        subscribeLibraryEvents,
        pickDirectory: workspace?.pickDirectory
          ? () => workspace.pickDirectory()
          : undefined,
        // 补全原文件: a native file dialog when this DSH offers one (resolves a path); otherwise the dialog has a path field and a browser picker.
        pickFile: workspace?.pickFile
          ? (options) => workspace.pickFile(options)
          : undefined,
        modelGroups,
        sessionModel,
        // The top-level page covers the conversation, where the assistant opens: reveal it, as askInChat does.
        // Absent when this DSH cannot open a session from the panel, so no link is drawn that would only say so when clicked;
        // `openAgent.canOpen(id, { parentId })` says whether one particular child can be opened (the link is drawn only then).
        openAgent: canOpenBackgroundAgent(ctx) ? Object.assign((id, options) => openBackgroundAgent(ctx, id,
          { ...options, reveal: placement === "page" ? () => {
            const layout = ctx.get("layout");
            if (typeof layout?.selectPanel !== "function") throw new Error(ui("从会话列表打开它。"));
            return layout.selectPanel(null);
          } : undefined }), { canOpen: (id, options) => canOpenBackgroundAgent(ctx, id, options) }) : undefined,
        // WP15: DSH's plugin manager page, scrolled to StudyHub when the host offers that.
        openPluginManager: ctx.get("layout")?.selectPanel
          ? () => {
              const navigation = ctx.get("pluginNavigation");
              if (navigation?.openBundle) navigation.openBundle(STUDYHUB_PACKAGE);
              else ctx.get("layout").selectPanel("plugins");
            }
          : undefined,
        openDocument: path => ctx.get('sidebarRight')?.openResource(sessionFileAddress(sessionId, path)),
        // 发给主会话's 去主会话 (a kept receipt): the same switch askInChat makes after it fills the box; absent where this DSH cannot show the chat.
        showChat: (placement === "page" ? typeof ctx.get("layout")?.selectPanel === "function" : hasOpenView) ? () => showChat() : undefined,
        // Cross-workspace jump: create a new conversation in the notebook's
        // own workspace and select it; the study tab there opens that library.
        // Throws at call time when the host lacks the sessions create face.
        openWorkspaceNotebook: async (cwd) => {
          const sessions = ctx.get("sessions");
          if (!sessions?.create || !sessions?.open)
            throw new Error(ui("当前 DSH 版本不支持跳转到其他工作区"));
          const id = await sessions.create({ cwd });
          sessions.open(id);
          return id;
        },
        // Prefill (never auto-send) this session's composer, and never over what the learner already typed (ui/host/composer-draft.js):
        // 'filled', 'kept' (their words stay; the app copies the prompt) or false (no chat here: the app copies).
        askInChat: (text) => {
          let actx, conversation;
          try {
            actx = ctx.get("sessions")?.scope?.(sessionId);
            conversation = actx?.get("conversation");
          } catch {
            return false;
          }
          const outcome = fillComposer(conversation, actx, text);
          // StudyHub covers the chat; switch so the draft is visible. A kept box stays behind StudyHub, whose notice says the prompt was copied.
          if (outcome === "filled") try { showChat(); } catch { /* the draft is in; the learner can switch views themselves */ }
          return outcome;
        },
        // The picture of a page beside the text (ui/host/composer-draft.js). chatTakesPictures -> true / false as the host declares for the model this conversation
        // will use next, undefined when it cannot say, null where this DSH has no attachment faces: a picture for a text model would block the whole message.
        chatTakesPictures: async () => {
          let faces = false;
          try { const actx = ctx.get("sessions")?.scope?.(sessionId); faces = canAttachToComposer(actx?.get("conversation"), actx); } catch { /* no faces */ }
          if (!faces) return null;
          const route = models?.directoryFor?.(sessionId)?.store?.getSnapshot?.()?.current || latestSeatRef.current.sessionModel;
          if (!route?.provider) return undefined;
          return (await call("chat.model.images", { provider: route.provider, model: route.model }))?.takes ?? undefined;
        },
        attachToChat: async (files) => {
          try {
            const actx = ctx.get("sessions")?.scope?.(sessionId);
            return await attachToComposer(actx?.get("conversation"), actx, sessionId, files);
          } catch {
            return false;
          }
        },
        stageFocusImages: async (files) => {
          const encoded = await Promise.all((files || []).map((file) => {
            if (typeof file?.dataUrl === "string") return Promise.resolve({ name: file.name || "focus.png", dataUrl: file.dataUrl });
            return new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve({ name: file?.name || "focus.png", dataUrl: String(reader.result || "") });
              reader.onerror = () => reject(reader.error || new Error("Failed to read image"));
              reader.readAsDataURL(file);
            });
          }));
          return call("focus.images.stage", { files: encoded });
        },
        noteInChat: (text) => {
          try { const actx = ctx.get("sessions")?.scope?.(sessionId); noteInComposer(actx?.get("conversation"), actx, text); } catch { /* the receipt says it too */ }
        },
        onReviewState: (run) => call("panel.visible", { placement,
          sequence: ++visibleSequence.current,
          run: run ? { id: run.id, deckId: run.deckId, card: run.card && { id: run.card.id },
            index: run.index, total: run.total, mode: run.mode, feedback: run.feedback,
            picks: run.picks, revealed: run.revealed, complete: run.complete } : null }).catch(() => {}),
        // Optional: keep the question in the right sidebar while the main area shows chat.
        // Resolves once the sidebar seat shows the run (then the main area returns to chat); rejects with the reason it could not, for the button to say.
        // The top-level page covers the conversation and with it the right sidebar, so there the conversation is revealed first and the sidebar is
        // asked to open until it takes the run (it mounts a moment later); if it never does, the page is brought back with the reason.
        openInSidebar:
          placement !== "sidebar" && ctx.get("sidebarRight")?.openTab
            ? async (runId) => {
                if (!ctx.get("sidebarRight")?.openTab) throw new Error(ui("当前 DSH 没有右栏，题目留在这里。"));
                const onPage = placement === "page";
                const taken = awaitHandoff(sessionId, runId);
                deliverRun(sessionId, runId);
                if (onPage) try { showChat(); } catch (failure) { settleHandoff(sessionId, runId, failure); }
                const openTab = () => {
                  try { ctx.get("sidebarRight")?.openTab("study-workspace"); }
                  catch (failure) { if (!onPage) settleHandoff(sessionId, runId, failure); }
                };
                openTab();
                // The sidebar mounts a moment after it is asked: ask again every HANDOFF_RETRY_MS until it takes the run (a self-scheduling timeout, stopped below).
                let retry = 0, asking = onPage;
                const askAgain = () => { if (!asking) return; retry = setTimeout(() => { openTab(); askAgain(); }, HANDOFF_RETRY_MS); };
                askAgain();
                try { await taken; }
                catch (failure) {
                  if (!onPage) throw failure;
                  const reason = ui("右栏没有打开。先回到主会话并打开右栏，再回来点「在右栏打开」。");
                  handoffNotes.set(sessionId, uiFormat("没能放进右栏：{0}", [reason]));
                  try { ctx.get("layout")?.selectPanel(STUDYHUB_PANEL); } catch { /* the page may still be showing */ }
                  throw new Error(reason);
                } finally { asking = false; clearTimeout(retry); }
                if (!onPage) try { showChat(); } catch { /* the run is in the sidebar; the learner can switch views themselves */ }
              }
            : undefined,
        takeHandoff:
          placement === "sidebar"
            ? listener => takeDelivery(handoff, handoffListeners, sessionId, runId =>
              Promise.resolve().then(() => listener(runId)).then(
                () => settleHandoff(sessionId, runId),
                failure => settleHandoff(sessionId, runId, failure)))
            : undefined,
        takeStudyReference:
          placement === "sidebar"
            ? listener => takeDelivery(studyReferences, studyReferenceListeners, sessionId, listener)
            : undefined,
        takeGuidedStudy:
          placement === "sidebar"
            ? listener => takeDelivery(guidedSessions, guidedSessionListeners, sessionId, listener)
            : undefined,
        openGuidedStudy: (session) => {
          deliverGuidedStudy(sessionId, session);
          ctx.get("sidebarRight")?.openTab("study-workspace");
        },
        };
      },
      [workspace, modelGroups, sessionModel, sessionId, hasOpenView, placement, call, models, subscribeLibraryEvents],
    );
    const seat = (
      <div className="study-seat" {...seatLook}><StudyBoundary>
        {movedNote && <InlineMessage tone="warning" onDismiss={() => setMovedNote("")}>{movedNote}</InlineMessage>}
        {placement === "sidebar" && candidateIntent?.candidates?.length > 0 &&
          <Dialog title={ui("选择要打开的题目")} size="md" onClose={() => deliverCandidates(sessionId, null)}>
            {candidateError && <InlineMessage tone="error">{candidateError}</InlineMessage>}
            <div className="study-panel-candidates">
              {candidateIntent.candidates.map((item) =>
                <Button variant="surface" className="study-panel-candidates__choice" key={`${item.deckId}:${item.cardId}`} onClick={() => chooseCandidate(item)}>
                  <small>{item.deckTitle} · {item.topic || ui("未分类")}</small>
                  <span>{item.prompt}</span>
                </Button>)}
            </div>
          </Dialog>}
        <App key={sessionId || "empty"} call={call} host={host} />
      </StudyBoundary></div>
    );
    // DSH floats its composer over the conversation view; reserve its height there.
    return placement === "main"
      ? <div className="study-seat-frame" data-conversation-composer-overlay="">{seat}</div>
      : seat;
  }
  const SidebarSeat = (props) => <Seat {...props} placement="sidebar" />;
  const startSession = () => ctx.get("uiWorkspace")?.startSession?.();
  function StudyHubPage({ sessionId }) {
    if (!sessionId) return <NoSessionNotice onStart={ctx.get("uiWorkspace")?.startSession ? startSession : undefined} />;
    return <div className="studyhub-page"><Seat sessionId={sessionId} placement="page" /></div>;
  }
  const created = { Seat, SidebarSeat, StudyHubPage, makeCall, openCard };
  workspaceHosts.set(ctx, created);
  return created;
}

export function apply(ctx, registerDocumentLearning) {
  const { Seat, SidebarSeat, StudyHubPage, makeCall, openCard } = createWorkspaceHost(ctx);
  registerDocumentLearning(ctx, makeCall, openCard);
  ctx.effect(
    () =>
      ctx.locale.register("study-workspace", {
        zh: { tab: "StudyHub", page: "StudyHub", guide: "用你的资料出题、练习与间隔复习" },
        en: { tab: "StudyHub", page: "StudyHub", guide: "Cited flashcards, quizzes and spaced review from your materials" },
      }),
    "study copy",
  );
  const t = ctx.locale.bind("study-workspace");
  ctx.slots.inject("conversation.view", () =>
    ctx.slots.register(
      {
        name: "conversation.view",
        id: "study-workspace",
        order: 26,
        locale: "study-workspace",
        label: () => t("tab"),
      },
      Seat,
    ),
  );
  ctx.inject(["sidebarRightTabs"], (c) => {
    const dispose = c.sidebarRightTabs.register({
      id: "study-workspace",
      kind: "study-workspace",
      title: () => t("tab"),
      guide: [
        { order: 26, title: () => t("tab"), description: () => t("guide") },
      ],
    });
    const body = c.slots.inject("sidebar.right.pane.tab", () =>
      c.slots.register(
        {
          name: "sidebar.right.pane.tab",
          key: "study-workspace",
          locale: "study-workspace",
        },
        SidebarSeat,
      ),
    );
    return () => {
      body?.();
      dispose?.();
    };
  });
  /* Top-level StudyHub page (P01): a root `main` panel with a labelled entry in
     DSH's left sidebar, reachable without sending a message. Its child slot is
     `session-maybe` scoped, so like the Conversation it follows the session DSH
     has selected (DSH creates a blank one in the default workspace at boot). */
  const StudyHubPanel = ({ renderSlot }) => renderSlot(PAGE_SLOT, {});
  ctx.slots.inject("main", () =>
    ctx.slots.register(
      {
        name: "main",
        key: STUDYHUB_PANEL,
        locale: "study-workspace",
        children: { [PAGE_SLOT]: { kind: "single", scope: "session-maybe" } },
      },
      StudyHubPanel,
    ),
  );
  ctx.slots.inject(PAGE_SLOT, () =>
    ctx.slots.register({ name: PAGE_SLOT, locale: "study-workspace" }, StudyHubPage),
  );
  ctx.slots.inject("sidebar.panellist", () =>
    ctx.slots.register(
      {
        name: "sidebar.panellist",
        id: STUDYHUB_PANEL,
        // Plugins sits at 0: StudyHub is listed first.
        order: -10,
        locale: "study-workspace",
        label: () => t("page"),
      },
      StudyHubGlyph,
    ),
  );
  /* First enable lands on StudyHub once. The flag is per browser profile;
     without durable storage it would steal the main view on every load, so
     it does nothing there. selectPanel throws until the panel is registered. */
  ctx.effect(() => {
    const storage = browserStorage(window);
    let seen = true;
    try { seen = !storage || !!storage.getItem(WELCOME_KEY); } catch { seen = true; }
    if (seen) return;
    let tries = 0, timer;
    const land = () => {
      try {
        const layout = ctx.get("layout");
        if (!layout?.selectPanel) throw new Error("layout is not ready");
        layout.selectPanel(STUDYHUB_PANEL);
      } catch {
        if (++tries < 20) timer = setTimeout(land, 150);
        return;
      }
      try { storage.setItem(WELCOME_KEY, new Date().toISOString()); } catch { /* shown once this load */ }
    };
    timer = setTimeout(land, 0);
    return () => clearTimeout(timer);
  }, "studyhub first-run landing");
}
