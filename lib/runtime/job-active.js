/** Whether a runtime job entry is still active (running, queued, or cancelling). */
export const activeJob = (job) => ['running', 'queued', 'cancelling'].includes(job.status);
