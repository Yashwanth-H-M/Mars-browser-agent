import { useState } from 'react';
import { Button } from '@src/ui/components';
import { t } from '@src/ui/i18n';
import type { MessageKey } from '@src/ui/i18n';
import { CheckIcon } from '@src/ui/icons';
import { requestOptionalPermissions, useGrantedPermissions } from '@src/ui/optional-permissions';
import type { GrantedPermissions } from '@src/ui/optional-permissions';
import { SettingsCard, SettingsRow } from './SettingsCard';

const FEATURES: Array<{ label: MessageKey; hint: MessageKey; allowed: (g: GrantedPermissions) => boolean }> = [
  { label: 'perm.features.tabGroups', hint: 'perm.features.tabGroupsHint', allowed: g => g.tabGroups },
  { label: 'perm.features.notifications', hint: 'perm.features.notificationsHint', allowed: g => g.notifications },
  {
    label: 'perm.features.files',
    hint: 'perm.features.filesHint',
    allowed: g => g.downloads,
  },
];

function Mark({ allowed }: { allowed: boolean }) {
  return allowed ? (
    <span
      role="img"
      aria-label={t('perm.features.allowed')}
      className="flex size-6 items-center justify-center rounded-full bg-emerald-700 text-white">
      <CheckIcon size={14} />
    </span>
  ) : (
    <span
      role="img"
      aria-label={t('perm.features.notYet')}
      className="block size-6 rounded-full border-2 border-nb-border"
    />
  );
}

const permissions = [['tabGroups'], ['notifications'], ['downloads']] as const;
export function BrowserFeaturesCard() {
  const granted = useGrantedPermissions();
  const [refused, setRefused] = useState<number | null>(null);
  return (
    <SettingsCard className="flex flex-col gap-5">
      {FEATURES.map((f, i) => {
        const yes = !!granted && f.allowed(granted);
        return (
          <SettingsRow
            key={f.label}
            label={i === 2 ? 'Save files' : t(f.label)}
            description={i === 2 ? 'Save files you review. Opening a download asks separately.' : t(f.hint)}
            icon={<Mark allowed={yes} />}>
            {yes ? (
              <span className="connected-label">{t('perm.features.allowed')}</span>
            ) : (
              <Button
                disabled={!granted}
                onClick={() => void requestOptionalPermissions(permissions[i]).then(ok => setRefused(ok ? null : i))}>
                {refused === i ? 'Try again' : 'Allow'}
              </Button>
            )}
          </SettingsRow>
        );
      })}
      {refused !== null && !granted?.[permissions[refused][0]] && (
        <p role="status">Access was not granted. You can continue or try again in Settings.</p>
      )}
    </SettingsCard>
  );
}
