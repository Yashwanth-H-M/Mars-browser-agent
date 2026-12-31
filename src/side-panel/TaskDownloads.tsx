import { t } from '@src/ui/i18n';
import { taskSummary } from './activity-label';
import { detailedLog, runTag, taskStatus } from './task-log';
import type { PanelState } from './state';

/** Saves text as a file from the panel, through an anchor's download. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(
    new Blob([text], { type: filename.endsWith('.json') ? 'application/json' : 'text/markdown' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TaskDownloads({ state }: { state: PanelState }) {
  const status = taskStatus(state);
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 border-b border-nb-border px-3 py-1.5 text-xs">
      {runTag(state) && <span className="mr-auto font-mono text-nb-muted">#{runTag(state)}</span>}
      {status === 'partial' && (
        <span role="status" className="mr-auto font-medium">
          {t('status.partial')}
        </span>
      )}
      <button
        type="button"
        className="py-1 underline underline-offset-2"
        onClick={() => downloadText('mars-task-summary.md', taskSummary(state, chrome.runtime.getManifest().version))}>
        {t('panel.saveSummary')}
      </button>
      <button
        type="button"
        className="py-1 font-medium underline underline-offset-2"
        title={t('panel.logsHint')}
        onClick={() =>
          downloadText(
            'mars-task-log.json',
            JSON.stringify(detailedLog(state, chrome.runtime.getManifest().version), null, 2),
          )
        }>
        {t('panel.downloadLogs')}
      </button>
    </div>
  );
}
