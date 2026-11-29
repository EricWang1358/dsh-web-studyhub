import { ui } from './i18n.js';
import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { audioFocusPending } from './audio-focus.js';
import { hasContext } from './capabilities.js';
import { KEY_FIELDS } from '../lib/audio-providers.js';
import { SETTINGS_GROUPS, categoriesFor, categoryForAnchor, initialCategory, settingsGroupState } from './settings-groups.js';
import { Button, CrashFallback, LoadingState, PageHeader } from './components/index.js';
import { useStudy } from './study-context.jsx';
import { useComponentCss } from './components/css.js';
import fieldsCss from './components/fields.css';
import { useInjectCss } from './shared.js';
import css from './settings.css';
import { loadMineruLocal, loadMineruSettings } from './use-mineru.js';
import { loadRetrievalStatus } from './retrieval-status.js';
import { readText, writeText } from './storage.js';
import { peekQuery, useHostQuery } from './host-query.js';
import { useLiveEffect } from './use-async.js';
import { useScrollEdges } from './components/use-scroll-edges.js';

/* App names the file of an export with this; it lives in its own module so the page does not load the backup section for it. */
export { backupFileName } from './settings/backup-name.js';

/* 设置视图: a list of categories on the left and one category on the right. Which categories exist, what each needs from the host and
   which pane it shows is declared once in ui/settings-groups.js; this page keeps what they share (what is set up, what is selected,
   the services every pane may use) and renders <category.Component {...services} />. */

/* ---------- categories: a list on the left, one category on the right ---------- */

const CATEGORY_KEY = 'study-settings-category';
const readCategory = () => readText(CATEGORY_KEY);
const writeCategory = (value) => { writeText(CATEGORY_KEY, value); /* the choice still applies this session */ };

/** The list of categories under the three group headings; the selected one is marked, and one that needs attention says so in words (not by colour alone). */
export function SettingsNav({ available, active, missing, onSelect }) {
  // Narrow layouts turn the list into a horizontal strip: the side with more categories beyond it fades (ui/components/scroll-fade.css, #747).
  const [navRef, edges, measureNav] = useScrollEdges();
  // The selected category keeps itself inside the strip, by its own ref (the strip's ref belongs to the fade hook).
  const activeBtn = useRef(null);
  useEffect(() => { activeBtn.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' }); }, [active]);
  return (
    <nav ref={navRef} className="settings-nav sh-fade-x" data-fade-start={edges.start || undefined} data-fade-end={edges.end || undefined}
      onScroll={measureNav} aria-label={ui('设置分类')}>
      {SETTINGS_GROUPS.map((group) => {
        const items = available.filter((category) => category.group === group.id);
        if (!items.length) return null;
        return (
          <div className="settings-nav__group" key={group.id}>
            <p className="settings-nav__label">{ui(group.title)}</p>
            <ul>
              {items.map((category) => (
                <li key={category.id}>
                  <Button variant="surface" className="settings-nav__item" data-category={category.id} ref={active === category.id ? activeBtn : null}
                    aria-current={active === category.id ? 'page' : undefined} onClick={() => onSelect(category.id)}>
                    <span>{ui(category.title)}</span>
                    {missing.includes(category.id) && <span className="settings-nav__todo">{ui('待设置')}</span>}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/** One pane, loaded on demand: a quiet loading line while its module arrives, and a retry if it cannot be loaded. */
class PaneBoundary extends React.Component {
  state = { error: null, Pane: this.props.category.Component };
  static getDerivedStateFromError(error) { return { error }; }
  retry = () => this.setState({ error: null, Pane: lazy(this.props.category.load) });
  render() {
    if (this.state.error) return <CrashFallback error={this.state.error} title={ui('这个页面没能打开')} retryLabel={ui('重新加载')} onRetry={this.retry} />;
    const { Pane } = this.state;
    return <Suspense fallback={<LoadingState />}><Pane {...this.props.services} /></Suspense>;
  }
}
const Pane = ({ category, services }) => <PaneBoundary key={category.id} category={category} services={services} />;

/* ---------- the page ---------- */

/** The services (call, act, busy, host, notify) come from useStudy(); the panels of the model, course and sample panes are drawn by the panes. */
export default function Settings({
  data,
  nav = null,
  settings,
  setSettings,
  legacy,
  setLegacy,
  exportData,
  onOpenRef = null,
  onRestored,
  initialProfile = null,
  appearance = null,
  tourActive = false,
  focusSection = '',
  onFocused,
}) {
  useInjectCss(css, 'study-settings');
  const { call, act, busy, host } = useStudy();
  // The section shell is a shared component; sections still written by hand elsewhere borrow its stylesheet.
  useComponentCss(fieldsCss, 'study-fields');
  const [profile, setProfile] = useState(initialProfile);
  useEffect(() => {
    act('coach.profile', {}, setProfile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What the host says is set up: read once, quietly (no model is called). It only decides which group starts open.
  const [loaded, setStatus] = useState(() => {
    const mineru = peekQuery('mineru.local.status', {});
    const mineruSettings = peekQuery('mineru.settings.get', {});
    const retrieval = peekQuery('retrieval.status', {});
    return {
      ...((mineru || mineruSettings) ? { mineru: { configured: ['ready', 'server-stopped'].includes(mineru?.state) || (mineruSettings?.mode === 'cloud' && !!mineruSettings?.token?.set) } } : {}),
      ...(retrieval ? { retrieval: { status: retrieval, plan: null } } : {}),
    };
  });
  // The audio keys are one of the host's shared answers (ui/host-query.js): a key saved in the audio pane changes this page's "set up" mark at once.
  const audioSettings = useHostQuery('audio.settings.get', {}, { enabled: typeof call === 'function' && hasContext(data, 'audio') }).data;
  const status = audioSettings ? { ...loaded, audio: { configured: KEY_FIELDS.some((field) => audioSettings[field]?.set) } } : loaded;
  useLiveEffect((live) => {
    if (typeof call !== 'function') return;
    const keep = (name) => (value) => { if (live() && value) setStatus((current) => ({ ...current, [name]: value })); };
    if (hasContext(data, 'audio')) {
      Promise.all([loadMineruLocal(call).catch(() => null), loadMineruSettings(call).catch(() => null)])
        .then(([localVal, cloudVal]) => {
          if (localVal || cloudVal) keep('mineru')({ configured: ['ready', 'server-stopped'].includes(localVal?.state) || (cloudVal?.mode === 'cloud' && !!cloudVal?.token?.set) });
        }, () => {});
    }
    if (hasContext(data, 'generation')) loadRetrievalStatus(call).then((value) => keep('retrieval')(value && { status: value, plan: null }), () => {});
  }, []);

  // What the host can show, what needs attention, and which category is selected: a deep link (the audio key, the search extension, the model) or the tour
  // points at one; otherwise the first that needs attention, otherwise the one used last.
  const capabilities = { audio: hasContext(data, 'audio'), generation: hasContext(data, 'generation'), system: hasContext(data, 'system') };
  const available = categoriesFor(capabilities);
  const state = settingsGroupState({ data, status });
  const missing = state.common.missing.concat(state.once.missing);
  const [active, setActive] = useState(() => initialCategory({ available, focusSection: focusSection || (audioFocusPending() ? 'settings-audio' : ''), missing, last: readCategory() }));
  const select = (id) => { setActive(id); writeCategory(id); };
  const openSchedule = () => {
    if (available.some((item) => item.id === 'data')) select('data');
    let tries = 0;
    const seek = () => {
      const target = typeof document !== 'undefined' && (document.querySelector('.sm2-settings') || document.querySelector('[data-tour="settings-data"]'));
      if (!target && tries++ < 120 && typeof requestAnimationFrame === 'function') { requestAnimationFrame(seek); return; }
      target?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(seek);
  };
  useEffect(() => {
    if (!focusSection) return undefined;
    const linked = categoryForAnchor(focusSection);
    if (linked && available.some((item) => item.id === linked)) setActive(linked);
    // The linked pane is lazy: wait (up to ~2 s of frames) until its section exists, then scroll and clear the request.
    let frame = 0, tries = 0;
    const seek = () => {
      const anchor = document.querySelector(`[data-tour="${focusSection}"]`);
      if (!anchor && tries++ < 120) { frame = requestAnimationFrame(seek); return; }
      for (let el = anchor?.parentElement; el; el = el.parentElement) if (el.tagName === 'DETAILS' && !el.open) el.open = true;
      anchor?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
      onFocused?.();
    };
    frame = requestAnimationFrame(seek);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSection]);
  // Everything a pane may need. Panes take what they use and nothing else.
  const services = { data, nav, busy, act, host, settings, setSettings, legacy, setLegacy,
    exportData, onOpenRef, onRestored, appearance, profile, setProfile, capabilities, status, openSchedule };
  const selected = available.find((item) => item.id === active) || available[0];
  return (
    <section className="page settings-page">
      <PageHeader title={ui('设置')} description={ui('资料、题库、复习节奏与模型，由你掌控。')} />
      {tourActive ? (
        /* The tour points at sections anywhere on the page: show every category, one after another. */
        <div className="settings-all">{available.map((item) => <Pane key={item.id} category={item} services={services} />)}</div>
      ) : (
        <div className="settings-layout">
          <SettingsNav available={available} active={selected?.id} missing={missing} onSelect={select} />
          <div className="settings-pane" role="region" aria-label={ui(selected?.title || '')}>{selected && <Pane category={selected} services={services} />}</div>
        </div>
      )}
    </section>
  );
}
