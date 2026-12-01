import React from 'react';
import CompanionViewer from '../../companions/CompanionViewer.jsx';

export default function CompanionModal({ modal, onClose, inlinePractice }) {
  return <CompanionViewer key={modal.id || modal.companionId || 'companion'} modal={modal} onClose={onClose} inlinePractice={inlinePractice} />;
}
