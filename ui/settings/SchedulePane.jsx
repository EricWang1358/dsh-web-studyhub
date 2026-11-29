import React from 'react';
import { ScheduleSection } from './ScheduleSection.jsx';

export default function SchedulePane({ data, settings, setSettings }) {
  return <ScheduleSection key={data.root} root={data.root} settings={settings} saved={data.settings} setSettings={setSettings} />;
}
