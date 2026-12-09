import React from 'react';
import { loadJobTiming } from '../lib/contracts/job-contract.js';
import { deferredView } from './deferred-view.jsx';
import { lazyBoundary } from './lazy-boundary.jsx';
import { ui } from './i18n.js';
import { LoadingState } from './components/index.js';

// A view owns its loading boundary, so unrelated study surfaces stay visible.
// LiveClass remains mounted across page navigation to preserve recording.
// Only the landing home (StudyMap) stays in the workspace's first load; secondary and daily pages
// (sources, generate, draft, review, wrong book, settings, statistics, mock exam, exam prep, outline, review book, board, …)
// arrive with their own chunk when first opened (#562, #2248).
// The board's subscription (ui/board/use-board.js) stays with the shell, which shows its badge on every page.
export const BlogNotes = deferredView(() => import("./BlogNotes.jsx"));
export const Skeleton = deferredView(() => import("./Skeleton.jsx"));
export const Workflows = deferredView(() => import("./Workflows.jsx"));
export const Graph = deferredView(() => import("./Graph.jsx"));
export const TaskConsole = deferredView(async () => {
  const [{ default: Console }, jobTiming] = await Promise.all([import('./tasks/TaskConsole.jsx'), loadJobTiming()]);
  return { default: props => <Console {...props} jobTiming={jobTiming} /> };
});
export const AudioDashboard = deferredView(() => import("./AudioDashboard.jsx"));
export const DocumentViewer = deferredView(() => import("./document-preview/DocumentViewer.jsx"));
export const LiveClass = deferredView(() => import("./LiveClass.jsx"));
export const GuidedStudy = deferredView(() => import("./guided-study/GuidedStudyWorkbench.jsx"));
export const Dashboard = deferredView(() => import("./Dashboard.jsx"));
export const Exam = deferredView(() => import("./Exam.jsx"));
export const ExamHub = deferredView(() => import("./exam/ExamHub.jsx"));
export const ExamPrep = deferredView(() => import("./exam-prep/ExamPrep.jsx"));
export const ExamCoach = deferredView(() => import("./ExamCoachPage.jsx"));
export const CourseOutline = deferredView(() => import("./outline/CourseOutline.jsx"));
export const BookPage = deferredView(() => import("./book/BookPage.jsx"));
export const Board = deferredView(() => import("./Board.jsx"));
export const Settings = deferredView(() => import("./Settings.jsx"));
export const Generate = deferredView(() => import("./Generate.jsx"));
export const WrongBook = deferredView(() => import("./WrongBook.jsx"));
export const Sources = deferredView(() => import("./Sources.jsx"));
export const Draft = deferredView(() => import("./Draft.jsx"));
export const Review = deferredView(() => import("./Review.jsx"));
export const Manage = lazyBoundary(() => import("./app/modals/LazyDialogs.jsx"), {
  pick: (mod) => mod.Manage,
  loading: () => <LoadingState label={ui('正在打开学习工作区…')} />,
});
export const AudioImport = lazyBoundary(() => import("./AudioImport.jsx"), {
  loading: () => <LoadingState label={ui('正在打开…')} />,
});
