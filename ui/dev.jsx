import React from "react";
import { createRoot } from "react-dom/client";
// The global sheets (ui/styles.js) first, then the views: the real host injects them in this order
// (plugin styles on apply, view styles on first mount), and equal-specificity
// ties must resolve the same way in the preview as they do in the host.
import "./styles.js";
import "./appearance-themes.css";
import "./appearance-craft.css";
import "./appearance-minimal.css";
import "./accent.css";
import './audio-dashboard.css';
import App from "./App.jsx";
import host from "./host/preview.js";
import StudyBoundary from "./host/StudyBoundary.jsx";
import { renderBootFallback } from "./host/boot-fallback.js";
document.title = "StudyHub";
const call = async (action, args = {}) => {
  const response = await fetch("/api/call", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Study-Token": window.STUDY_TOKEN,
    },
    body: JSON.stringify({ action, args }),
  });
  const result = await response.json();
  if (!result.ok) throw Object.assign(new Error(result.error), { code: result.code });
  return result.value;
};
const rootElement = document.getElementById("root");
try {
  if (!rootElement) throw new Error("Missing #root element");
  createRoot(rootElement).render(
    <StudyBoundary scope="standalone">
      <App call={call} host={host} />
    </StudyBoundary>,
  );
} catch (error) {
  console.error("[study-workspace] preview boot failed:", error);
  renderBootFallback(rootElement, error);
}
