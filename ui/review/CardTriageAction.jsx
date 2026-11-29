import React from "react";
import { Button } from "../components/index.js";
import { ui, uiFormat } from "../i18n.js";

const RESCUE_NAME = {
  confusable_contrast: "confusable",
  book_retell: "book-retell",
  prereq_branch: "prereq",
  fix_question: "fix",
};

/** The same action affordance in a round's look-back and the wrong book. */
export default function CardTriageAction({ route, ready = false, pairId, label, surface = "review", variant = "quiet", ...props }) {
  const experiment = route === "rescue_companion";
  if (!experiment && !Object.hasOwn(RESCUE_NAME, route)) return null;
  const rescueName = experiment ? (ready ? "experiment-open" : "experiment") : RESCUE_NAME[route];
  const opensPlace = route !== "fix_question" && (!experiment || ready);
  const experimentLabel = ready ? "打开 4 页交互实验" : "做一个 4 页交互实验";
  const labels = {
    confusable_contrast: pairId ? uiFormat("对比辨析 {0}", [pairId]) : ui("对比辨析易混概念"),
    rescue_companion: ui(experimentLabel),
    book_retell: ui("去全书讲一遍"),
    prereq_branch: ui("先练前置题"),
    fix_question: ui("这题有问题，交给后台修"),
  };
  return <Button variant={variant} size="sm" icon={experiment && !ready ? "sparkle" : undefined} iconEnd={opensPlace ? "arrow-right" : undefined}
    data-triage-route={surface === "review" ? route : undefined} data-rescue={surface === "wrongbook" ? rescueName : undefined} {...props}>
    {label ?? labels[route]}
  </Button>;
}
