import React from 'react';
import LegacyImportSection from './LegacyImportSection.jsx';
import { BackupSection } from './BackupSection.jsx';

export default function DataPane({ data, nav, legacy, setLegacy, exportData, onRestored }) {
  return <>
    <BackupSection root={data.root} jobs={data.jobs} nav={nav} exportData={exportData} onRestored={onRestored} />
    <LegacyImportSection legacy={legacy} setLegacy={setLegacy} />
  </>;
}
