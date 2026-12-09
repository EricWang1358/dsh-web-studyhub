// @ts-check
import { previewSchedule } from '../../lib/contracts/study-contract.js';

/** @typedef {Pick<import('../../lib/contracts/study-contract.js').ScheduleSettings, 'request_retention' | 'maximum_interval'>} ScheduleFields */

/** @param {Partial<Record<keyof ScheduleFields, unknown>>} [settings] @returns {ScheduleFields} */
export function scheduleSettingsNumbers(settings = {}) {
  return {
    request_retention: Number(settings.request_retention),
    maximum_interval: Number(settings.maximum_interval),
  };
}

/** @param {ScheduleFields} settings */
export function schedulePreview(settings) {
  const reviews = 5;
  const good = previewSchedule(settings, { grade: 4, reviews });
  const hard = good && previewSchedule(settings, { grade: 3, reviews });
  return { good, hard };
}
