// Settings → Data: the Privacy choices, how much is stored, where to delete one conversation, the conversations the old Nanobrowser left
// (export or delete), and Delete everything, which the worker carries out so that running tasks stop first.
import { useEffect, useState } from 'react';
import { Button, Notice } from '@src/ui/components';
import { SettingsCard } from './SettingsCard';
import { PrivacyCard } from './PrivacyCard';
import { t } from '@src/ui/i18n';
import { DATA_REQUEST } from '@src/ui/protocol';
import { useStorage } from '@src/ui/hooks';
import {
  hasLegacyKeys,
  deleteLegacyKeys,
  deleteOldChats,
  oldChatsFilename,
  oldChatsMarkdown,
  oldChatsStorage,
  readOldChats,
} from '@src/store/legacy';
import type { OldChat } from '@src/store/legacy';

const NO_CHATS: OldChat[] = [];

/** Saves the old conversations as one Markdown file, through an anchor's download. */
async function exportOldChats(): Promise<void> {
  const now = Date.now();
  const url = URL.createObjectURL(new Blob([oldChatsMarkdown(await readOldChats(), now)], { type: 'text/markdown' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: oldChatsFilename(now) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The old version's conversations, shown while there are any. */
function PreviousCard({ onDeleted }: { onDeleted: () => void }) {
  const chats = useStorage(oldChatsStorage, NO_CHATS);
  const [confirming, setConfirming] = useState(false);
  if (!chats.length) return null;
  return (
    <SettingsCard
      title={t('data.previous')}
      description={t(chats.length === 1 ? 'data.previousHintOne' : 'data.previousHint', { count: chats.length })}
      className="flex flex-col gap-2">
      {confirming ? (
        <div className="flex gap-2">
          <Button
            variant="danger"
            onClick={() =>
              void deleteOldChats().then(() => {
                setConfirming(false);
                onDeleted();
              })
            }>
            {t('data.previousConfirm')}
          </Button>
          <Button variant="ghost" onClick={() => setConfirming(false)}>
            {t('common.cancel')}
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button onClick={() => void exportOldChats()}>{t('history.export')}</Button>
          <Button variant="danger" onClick={() => setConfirming(true)}>
            {t('history.delete')}
          </Button>
        </div>
      )}
    </SettingsCard>
  );
}

function size(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function DataSection() {
  const [used, setUsed] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void hasLegacyKeys().then(setLegacy, () => setFailed(true));
  }, []);
  async function removeData(all: boolean) {
    setDeleted(false);
    setFailed(false);
    try {
      if (all) {
        const result = await chrome.runtime.sendMessage({ type: DATA_REQUEST, op: 'delete-all' });
        if (result?.ok !== true) throw new Error();
        setConfirming(false);
        setDeleted(true);
      } else {
        await deleteLegacyKeys();
      }
      setLegacy(false);
      measure();
    } catch {
      setFailed(true);
    }
  }
  const measure = () =>
    void navigator.storage
      ?.estimate()
      .then(e => setUsed(e.usage ?? null))
      .catch(() => setUsed(null));
  useEffect(measure, []);
  return (
    <div className="flex flex-col gap-6">
      <h2 className="sr-only">{t('settings.nav.data')}</h2>
      <SettingsCard
        title={t('data.usage')}
        description={used === null ? '…' : t('data.usageLine', { used: size(used) })}
      />
      <SettingsCard title={t('data.conversations')} description={t('data.conversationsHint')} />
      <PreviousCard onDeleted={measure} />
      {failed ? <Notice tone="error">{t('data.cleanupError')}</Notice> : null}
      {legacy ? (
        <SettingsCard title={t('data.oldKeys')} description={t('data.oldKeysHint')}>
          <Button variant="danger" onClick={() => void removeData(false)}>
            {t('data.removeKeys')}
          </Button>
        </SettingsCard>
      ) : null}
      <PrivacyCard />
      <SettingsCard title={t('data.everything')} description={t('data.everythingHint')} className="flex flex-col gap-2">
        {deleted ? <Notice tone="ok">{t('data.deleted')}</Notice> : null}
        {confirming ? (
          <div className="flex gap-2">
            <Button variant="danger" onClick={() => void removeData(true)}>
              {t('data.everythingConfirm')}
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t('common.cancel')}
            </Button>
          </div>
        ) : (
          <Button className="self-start" variant="danger" onClick={() => setConfirming(true)}>
            {t('data.everything')}
          </Button>
        )}
      </SettingsCard>
    </div>
  );
}
