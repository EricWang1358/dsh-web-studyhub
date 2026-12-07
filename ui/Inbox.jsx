import { ui, uiFormat, uiLocale } from "./i18n.js";
import { formatAgo } from "./format.js";
import React from "react";
import { Badge, Button, EmptyState, IconButton, InlineMessage, ScrollWindow, Tooltip, focusQuietly, useNow } from "./components/index.js";
import { useDismiss } from "./components/use-dismiss.js";
import { useInjectCss } from "./shared.js";
import { inboxMissingPrompt, inboxOpenHint, inboxTone, inboxTopics } from "../lib/inbox-kinds.js";
import css from "./inbox.css";
import previewCss from "./inbox-preview.css";
import { useStudy } from "./study-context.jsx";

/* 顶栏信箱：会话或后台替学习者做完的事（改题、前置题、陪学回复、讲解追问、笔记草稿、
   音频转写、PDF 转换、译文、批改、原文补题）都投递到这里。点一条直接跳回那道题或那份
   结果；「全部已读」只清角标，不删记录。数据来自 snapshot.inbox，随轮询刷新。
   每种信件的名称、语气、点开提示都在 lib/inbox-kinds.js。 */

const NO_ITEMS = [];
const PANEL_ROWS = { "--sh-scroll-max": "min(360px, 55vh)" };
const useIsoLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/* 从没有过: the first letter arrives when the main chat or a background job does something for you. The one way on is 任务, where a
   background result exists before its letter does — so a learner who expected one can look there instead of waiting. */
function EmptyMailbox({ onOpenTasks }) {
  const topics = new Intl.ListFormat(uiLocale(), { style: "long", type: "conjunction" }).format(inboxTopics().map((topic) => ui(topic)));
  return <EmptyState size="sm" icon="mail" className="mailbox__empty" title={ui("信箱是空的")}
    description={uiFormat("{0}完成后会在这里提醒你，点一下就能跳回对应的地方。", [topics])}
    secondary={onOpenTasks && { label: ui("看后台任务"), iconEnd: "arrow-right", onClick: onOpenTasks }} />;
}

/** The card beside an entry: everything the list truncates, then what a click does. */
function Preview({ m }) {
  return <>
    {m.deckTitle && <span className="mailbox-preview__deck">{m.deckTitle}</span>}
    <span className="mailbox-preview__prompt">{m.missing ? ui(inboxMissingPrompt(m.kind)) : m.promptFull || m.prompt}</span>
    {(m.detailFull || m.detail) && <span className="mailbox-preview__detail">{m.detailFull || m.detail}</span>}
    <span className="mailbox-preview__hint">{ui(inboxOpenHint(m.kind, { missing: m.missing }))}</span>
  </>;
}

function Letter({ m, now, onOpen, onToggleRead, onUndo, close }) {
  const { busy } = useStudy();
  const tone = inboxTone(m.kind);
  const baseId = React.useId();
  const tipId = `${baseId}-tip`;
  const metaId = `${baseId}-meta`;
  const bodyId = `${baseId}-body`;
  return (
    <Tooltip id={tipId} layer interactive group="mailbox" outside=".mailbox__panel" placement="left-start" anchorClassName="mailbox__tip" className="mailbox-preview" content={<Preview m={m} />}>
      <div className={"mailbox__entry" + (m.read ? "" : " is-unread") + (m.missing ? " is-missing" : "")}>
        <Button variant="surface"
          type="button"
          className={"mailbox__item" + (m.read ? "" : " is-unread")}
          data-letter-id={m.id}
          aria-labelledby={`${metaId} ${bodyId}`}
          aria-describedby={tipId}
          lock={busy}
          aria-disabled={m.missing || undefined}
          onClick={() => {
            if (busy || m.missing) return;
            close();
            onOpen(m);
          }}
        >
          <span id={bodyId} className="mailbox__body">
            <span className="mailbox__prompt">{m.missing ? ui(inboxMissingPrompt(m.kind)) : m.prompt}</span>
            {m.detail && <span className="mailbox__detail">{m.detail}</span>}
          </span>
        </Button>
        <div className="mailbox__top">
          <span id={metaId} className="mailbox__meta">
            {!m.read && <span className="sh-visually-hidden">{ui("未读")} </span>}
            <Badge className="mailbox__badge" tone={tone} size="sm" icon={tone === "error" || tone === "warning"}>{ui(m.label)}</Badge>
            {m.count > 1 && <span className="mailbox__multi">{`×${m.count}`}</span>}
            <small className="mailbox__deck">{m.deckTitle}</small>
            <small className="mailbox__time">{formatAgo(m.at, now)}</small>
          </span>
          <span className="mailbox__actions">
            {m.canRevert && onUndo && (
              <Button variant="quiet" size="sm" className="mailbox__undo"
                lock={busy} onClick={() => onUndo(m)}>{ui("回退这次改题")}</Button>
            )}
            <Button size="sm" variant="quiet" className="mailbox__read-toggle" lock={busy}
              onClick={() => onToggleRead?.(m)}>{m.read ? ui("标为未读") : ui("标为已读")}</Button>
          </span>
        </div>
      </div>
    </Tooltip>
  );
}

/** Move keyboard focus across `.mailbox__item` rows inside the open mailbox panel. */
export function moveMailboxFocus(panelElement, event) {
  if (!panelElement || event.altKey || event.ctrlKey || event.metaKey) return false;
  if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return false;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  const inList = event.target === panelElement || !!event.target?.closest?.(".mailbox__list");
  if (!inList) return false;
  const rows = [...panelElement.querySelectorAll(".mailbox__item:not(:disabled)")];
  if (!rows.length) return false;
  const activeRow = event.target?.closest?.(".mailbox__row")?.querySelector?.(".mailbox__item") || null;
  const current = rows.indexOf(activeRow);
  let next = 0;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = rows.length - 1;
  else if (event.key === "ArrowDown") next = current < 0 ? 0 : Math.min(rows.length - 1, current + 1);
  else if (event.key === "ArrowUp") next = current < 0 ? rows.length - 1 : Math.max(0, current - 1);
  event.preventDefault();
  rows[next].focus?.();
  rows[next].scrollIntoView?.({ block: "nearest" });
  return true;
}

/** Handle arrow navigation and `r`/`R` read-state toggle inside the open mailbox panel. */
export function handleMailboxKeyDown(panelElement, event, { items = [], onToggleRead, busy = false } = {}) {
  if (!panelElement || event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return false;
  if (moveMailboxFocus(panelElement, event)) return true;
  if (!busy && typeof onToggleRead === "function" && !event.altKey && !event.ctrlKey && !event.metaKey
    && (event.key === "r" || event.key === "R")) {
    const tag = typeof event.target?.tagName === "string" ? event.target.tagName.toUpperCase() : "";
    if (tag === "INPUT" || tag === "TEXTAREA" || event.target?.isContentEditable) return false;
    const rowEl = event.target?.closest?.(".mailbox__row");
    const id = rowEl?.getAttribute?.("data-scroll-key")
      || rowEl?.querySelector?.("[data-letter-id]")?.getAttribute?.("data-letter-id");
    const letter = id ? items.find((m) => m.id === id) : null;
    if (letter) {
      event.preventDefault();
      onToggleRead(letter);
      return true;
    }
  }
  return false;
}

export default function Inbox({ inbox, onOpen, onReadAll, onToggleRead, onUndo, readError = "", defaultOpen = false, onOpenTasks }) {
  useInjectCss(css, "study-inbox");
  useInjectCss(previewCss, "study-inbox-preview");
  const { busy = false } = useStudy();
  const [open, setOpen] = React.useState(defaultOpen);
  const root = React.useRef(null);
  const unread = inbox?.unread || 0,
    items = inbox?.items || NO_ITEMS;

  const toggle = React.useRef(null), panel = React.useRef(null), readAll = React.useRef(null), wasOpen = React.useRef(false), prevUnread = React.useRef(unread);
  const panelId = React.useId();
  const now = useNow(30_000, { enabled: open });
  useDismiss({ open, onClose: () => setOpen(false), refs: root, returnFocusRef: toggle });
  // The panel is a dialog: focus goes into it on open and, unless the learner already went elsewhere, back to the toggle on close.
  React.useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const element = panel.current;
      focusQuietly(element?.querySelector("button:not(:disabled)") || element, { preventScroll: true });
    } else if (wasOpen.current) {
      wasOpen.current = false;
      const active = document.activeElement;
      if (!active || active === document.body) toggle.current?.focus({ preventScroll: true });
    }
  }, [open]);
  // When 全部已读 disables itself under focus (or unread drops to 0 while it holds focus), move focus inside the panel instead of letting it fall to document.body.
  useIsoLayoutEffect(() => {
    const cleared = prevUnread.current > 0 && unread === 0;
    prevUnread.current = unread;
    if (!open || !cleared || typeof document === "undefined") return;
    const active = document.activeElement;
    if (!active || active === document.body || active === document.documentElement || active === readAll.current) {
      const element = panel.current;
      focusQuietly(element?.querySelector(".mailbox__item:not(:disabled)") || element, { preventScroll: true });
    }
  }, [open, unread]);

  return (
    <div className="mailbox" ref={root}>
      <IconButton
        ref={toggle}
        icon="mail"
        className={"mailbox__toggle" + (unread ? " has-unread" : "")}
        data-tour="topbar-mailbox"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        label={unread ? uiFormat("信箱，{0} 条未读", [unread]) : ui("信箱")}
        title={unread ? uiFormat("{0} 条完成提醒未读", [unread]) : ui("信箱")}
        onClick={() => setOpen((v) => !v)}
      >
        {unread > 0 && <span className="mailbox__count">{unread > 99 ? "99+" : unread}</span>}
      </IconButton>
      {open && (
        <div id={panelId} className="mailbox__panel" ref={panel} tabIndex={-1} role="dialog" aria-label={ui("信箱")}
          onKeyDown={(event) => handleMailboxKeyDown(panel.current, event, { items, onToggleRead, busy })}>
          <div className="mailbox__head">
            <strong>{ui("信箱")}</strong>
            <small className="mailbox__sub" role="status" aria-live="polite" aria-atomic="true">{unread ? uiFormat("{0} 条未读", [unread]) : ui("都看过了")}</small>
            <Button ref={readAll} variant="quiet" size="sm" className="mailbox__read-all" disabled={!unread} onClick={onReadAll}>{ui("全部已读")}</Button>
          </div>
          {readError && <InlineMessage tone="error" className="mailbox__error">{uiFormat("没能标为已读：{0}", [readError])}</InlineMessage>}
          {items.length ? (
            <ScrollWindow className="mailbox__scroll" frameClassName="mailbox__scroll-frame" label={ui("信箱消息")} items={items} itemKey={(m) => m.id}
              listClassName="mailbox__list" itemClassName="mailbox__row" style={PANEL_ROWS}
              renderItem={(m) => <Letter m={m} now={now} onOpen={onOpen} onToggleRead={onToggleRead} onUndo={onUndo} close={() => setOpen(false)} />} />
          ) : <EmptyMailbox onOpenTasks={onOpenTasks ? () => { setOpen(false); onOpenTasks(); } : undefined} />}
        </div>
      )}
    </div>
  );
}
