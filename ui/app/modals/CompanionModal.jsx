import React from 'react';
import CompanionViewer from '../../companions/CompanionViewer.jsx';
import { useCompanionInlinePractice } from './CompanionInlineRun.jsx';

function CompanionModalWithPractice({ modal, onClose }) {
  const inlinePractice = useCompanionInlinePractice();
  return <CompanionViewer key={modal.id || modal.companionId || 'companion'} modal={modal} onClose={onClose} inlinePractice={inlinePractice} />;
}

export default function CompanionModal({ modal, onClose, inlinePractice }) {
  if (inlinePractice !== undefined) {
    return <CompanionViewer key={modal.id || modal.companionId || 'companion'} modal={modal} onClose={onClose} inlinePractice={inlinePractice} />;
  }
  return <CompanionModalWithPractice modal={modal} onClose={onClose} />;
}
