import React from 'react';
import { ui } from '../i18n.js';
import { Dialog, LoadingState } from '../components/index.js';
import { lazyBoundary } from '../lazy-boundary.jsx';
import { practiceArgs } from '../learning-navigation.js';
import { appendFocus } from '../generate-form.js';
import { useApp } from './app-context.js';
import { useCompanionInlinePractice } from './modals/CompanionInlineRun.jsx';
import SourceReaderDialog from './modals/SourceReaderDialog.jsx';

const dialogShell = (getTitle, size = 'md', extra = {}) => function ModalLoading(props) {
  return (
    <Dialog title={getTitle ? getTitle(props) : undefined} size={size} onClose={props.onClose} {...extra}>
      <LoadingState label={ui('正在打开…')} />
    </Dialog>
  );
};

const loadDialogs = () => import('./modals/LazyDialogs.jsx');
const lazyDialog = (name, options) => lazyBoundary(loadDialogs, { pick: (mod) => mod[name], ...options });

const RemoveDeckDialog = lazyDialog('RemoveDeckDialog', { loading: null });
const CourseSettings = lazyDialog('CourseSettings', {
  loading: dialogShell(({ data, courseId }) => (data?.courses || []).find((course) => course.id === courseId)?.name || ui('课程设置'), 'lg'),
});
const FocusIntakeDialog = lazyDialog('FocusIntakeDialog', { loading: dialogShell(() => ui('录入课程重点'), 'lg') });
const VoicePackDialog = lazyDialog('VoicePackDialog', { loading: dialogShell(() => ui('语音带学包'), 'md') });
const RemoveSampleDialog = lazyDialog('RemoveSampleDialog', { loading: null });
const AddSourceDialog = lazyDialog('AddSourceDialog', { loading: dialogShell(() => ui('添加资料'), 'md', { guardDrops: true }) });
const FlagDialog = lazyDialog('FlagDialog', { loading: null });
const SourceListDialog = lazyDialog('SourceListDialog', { loading: null });
const StartConfirmDialog = lazyDialog('StartConfirmDialog', { loading: null });
const CompanionModal = lazyDialog('CompanionModal', { loading: dialogShell(({ modal }) => modal?.title || ui('交互伴学页'), 'full') });
const CompanionBuildDialog = lazyDialog('CompanionBuildDialog', { loading: dialogShell(() => ui('交互伴学（生成跨学科伴学页 / 挂载伴学包）'), 'md') });

function CompanionModalHost({ modal, onClose }) {
  const inlinePractice = useCompanionInlinePractice();
  return <CompanionModal modal={modal} onClose={onClose} inlinePractice={inlinePractice} />;
}

/* The app's dialogs, each in its own file. `modal` (library state) says which one is open; any other value is the reader. */
const DIALOGS = {
  add: ({ onClose }) => <AddSourceDialog onClose={onClose} />,
  sources: ({ modal, onClose, app }) => <SourceListDialog modal={modal} run={app.session.run} data={app.data} onClose={onClose}
    onOpenSource={(source) => app.set.setModal({ type: 'source', source, ...(modal.pickPages ? { pickPages: true } : {}), ...(modal.back ? { back: true } : {}) })} />,
  flag: ({ onClose, app }) => <FlagDialog run={app.session.run} onClose={onClose} onUpdated={(nextFlag) => app.session.patchRun?.((prev) => (prev?.card?.id === app.session.run?.card?.id ? { ...prev, card: { ...prev.card, flag: nextFlag || undefined } } : prev))} />,
  source: ({ modal, onClose }) => <SourceReaderDialog modal={modal} onClose={onClose} />,
  companion: ({ modal, onClose }) => <CompanionModalHost modal={modal} onClose={onClose} />,
  companionBuild: ({ modal, onClose }) => <CompanionBuildDialog key={modal.course || 'companionBuild'} modal={modal} onClose={onClose} />,
  voicePack: ({ modal, onClose }) => <VoicePackDialog key={modal.deckId || modal.course || 'voicePack'} modal={modal} onClose={onClose} />,
  focusIntake: ({ modal, onClose, app }) => (
    <FocusIntakeDialog
      data={app.data}
      initialCourse={modal.course ?? app.data?.focus?.course ?? ''}
      initialTab={modal.tab || 'image'}
      initialGenerateAfter={!!modal.generateAfter}
      onClose={onClose}
      onStartFocusPractice={(course) => {
        onClose();
        app.intents.startReview(practiceArgs(undefined, { ...(course ? { course } : {}), focusOnly: true, fresh: true }));
      }}
      onGenerateCourse={(course) => app.intents.goGenerate({ genPatch: course ? { course } : undefined, closeModal: true })}
      onOpenPdfImport={(pdfFile, course) => app.set.setModal({ type: 'add', ...(course ? { course } : {}), resumeConversion: pdfFile })}
    />
  ),
};

/** Is the reader the open dialog? (ui/app/app-context.js, where the practice page reads it too.) */
export { readerOpen } from './app-context.js';

/** ModalRouter: the open library dialog, plus any stacked start confirmation above it. */
export function ModalRouter() {
  const app = useApp();
  const modal = app.lib.modal;
  const confirm = app.lib.startConfirm;
  const render = modal ? (DIALOGS[modal.type] || DIALOGS.source) : null;
  if (!render && !confirm) return null;
  return (
    <>
      {render ? render({ modal, app, onClose: () => app.set.setModal(null) }) : null}
      {confirm ? <StartConfirmDialog confirm={confirm} onClose={() => app.set.setStartConfirm(null)} data={app.data} /> : null}
    </>
  );
}

const AppModalHost = React.memo(function AppModalHost() {
  const app = useApp();
  const { data, core, nav, lib, set, tour, settingsEntry, intents } = app;
  const { courseSettings, setCourseSettings } = settingsEntry;
  const openCourseId = courseSettings?.id || courseSettings;
  const openCourse = openCourseId ? (data?.courses || []).find((item) => item.id === openCourseId) : null;
  const removing = lib.removingDeck?.root === data?.root ? data?.decks.find((deck) => deck.id === lib.removingDeck?.id) : null;
  return (
    <>
      {courseSettings && (
        <CourseSettings key={courseSettings.id ? `${courseSettings.id}:${courseSettings.mergeFrom.join(',')}` : courseSettings} data={data}
          courseId={openCourseId} mergeFrom={courseSettings.mergeFrom}
          onClose={() => setCourseSettings(null)}
          onGenerateTopic={openCourse && intents?.goGenerate ? (topic) => {
            setCourseSettings(null);
            intents.goGenerate({ genPatch: (cur) => ({ ...cur, course: openCourse.name, focus: appendFocus(cur.focus, topic) }), remember: true });
          } : undefined} />
      )}
      {tour.removingSample && <RemoveSampleDialog busy={tour.sampleBusy} onConfirm={tour.removeSampleData} onClose={() => tour.setRemovingSample(false)} />}
      {removing && (
        <RemoveDeckDialog key={`${data.root}:${removing.id}`} deck={removing} onClose={() => {
          // Opened from an archive notice (its button is gone): the focus goes back to the control the caller names, not to the page.
          const back = lib.removingDeck?.returnFocus;
          set.setRemovingDeck(null);
          if (back) setTimeout(() => document.querySelector(back)?.focus?.(), 30);
        }}
          onRemoved={(deck) => {
            set.setRemovingDeck(null);
            if (lib.managedDeck?.id === deck.id) set.setManagedDeck(null);
            if (nav.page === 'manage') nav.navigate('library');
            core.notify(ui('题组已永久删除，原始资料和作答记录已保留。'));
          }} />
      )}
      <ModalRouter />
    </>
  );
});

export default AppModalHost;
