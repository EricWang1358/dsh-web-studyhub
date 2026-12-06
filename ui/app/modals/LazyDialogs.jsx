/* Click-only dialogs, overlays and inline modal runners bundled behind one dynamic boundary so
   none of them join the workspace's initial static closure and esbuild does not fragment shared
   workspace dependencies into extra sequential loader waves (#1997). */
export { default as RemoveDeckDialog } from '../../RemoveDeckDialog.jsx';
export { default as CourseSettings } from '../../CourseSettings.jsx';
export { default as FocusIntakeDialog } from '../../FocusIntakeDialog.jsx';
export { default as VoicePackDialog } from '../../VoicePackDialog.jsx';
export { RemoveSampleDialog } from '../../tour/SampleControls.jsx';
export { default as AddSourceDialog, SourceForm } from './AddSourceDialog.jsx';
export { default as FlagDialog } from './FlagDialog.jsx';
export { default as SourceListDialog } from './SourceListDialog.jsx';
export { default as SourceReaderDialog } from './SourceReaderDialog.jsx';
export { default as BookInlineRun } from './BookInlineRun.jsx';
export { default as StartConfirmDialog } from './StartConfirmDialog.jsx';
export { default as CompanionModal } from './CompanionModal.jsx';
export { default as CompanionBuildDialog } from '../../companions/CompanionBuildDialog.jsx';
export { default as Tour } from '../../tour/Tour.jsx';
export { default as ShortcutHelp } from '../../ShortcutHelp.jsx';
export { default as HandOffSheet } from '../../hand-off/HandOffSheet.jsx';
export { default as HomeBookPlansBody } from '../../book/HomeBookPlansBody.jsx';
export { default as Manage } from '../../Manage.jsx';
