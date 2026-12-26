// The settings page. Each section reads and writes chrome.storage directly.
import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, settingsStorage } from '@src/store/settings';
import { useStorage } from '@src/ui/hooks';
import { setLanguage, t, useLanguage } from '@src/ui/i18n';
import { applyTheme } from '@src/ui/theme';
import type { MessageKey } from '@src/ui/i18n';
import { GeneralSection } from './GeneralSection';
import { ProvidersSection } from './ProvidersSection';
import { PermissionsSection } from './PermissionsSection';
import { ShortcutsSection } from './ShortcutsSection';
import { MemorySection } from './MemorySection';
import { DataSection } from './DataSection';
import { AboutSection } from './AboutSection';

import { websiteUrl } from '@src/ui/links';
import { SettingsIcon, PromptIcon, PinIcon, KeyboardIcon, HistoryIcon, FileIcon, LogoMark } from '@src/ui/icons';
const marks = [SettingsIcon, PromptIcon, PinIcon, KeyboardIcon, HistoryIcon, FileIcon, LogoMark];

const SECTIONS: Array<{ id: string; label: MessageKey; render: () => JSX.Element }> = [
  { id: 'general', label: 'settings.nav.general', render: () => <GeneralSection /> },
  { id: 'providers', label: 'settings.nav.providers', render: () => <ProvidersSection /> },
  { id: 'permissions', label: 'settings.nav.permissions', render: () => <PermissionsSection /> },
  { id: 'shortcuts', label: 'settings.nav.shortcuts', render: () => <ShortcutsSection /> },
  { id: 'memory', label: 'settings.nav.memory', render: () => <MemorySection /> },
  { id: 'data', label: 'settings.nav.data', render: () => <DataSection /> },
  { id: 'about', label: 'settings.nav.about', render: () => <AboutSection /> },
];

/** The section the address names (`#data`), or the first. */
function sectionFromHash(): string {
  const id = location.hash.slice(1).split('?')[0];
  return SECTIONS.some(s => s.id === id) ? id : SECTIONS[0].id;
}

export function App() {
  useLanguage();
  const settings = useStorage(settingsStorage, DEFAULT_SETTINGS);
  const [section, setSection] = useState(sectionFromHash);
  // A link to another section of this page changes only the hash.
  useEffect(() => {
    const onHash = () => setSection(sectionFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => void setLanguage(settings.uiLanguage), [settings.uiLanguage]);
  useEffect(() => applyTheme(settings.theme), [settings.theme]);
  const active = SECTIONS.find(s => s.id === section) ?? SECTIONS[0];
  const go = (id: string) => {
    setSection(id);
    history.replaceState(null, '', `#${id}`);
  };
  return (
    <div className="settings-shell">
      <aside>
        <div className="mars-brand">
          <LogoMark size={31} />
          Mars
        </div>
        <nav aria-label={t('settings.title')}>
          {SECTIONS.map((s, i) => {
            const Mark = marks[i];
            return (
              <button
                type="button"
                key={s.id}
                aria-current={s.id === section ? 'page' : undefined}
                onClick={() => go(s.id)}>
                <Mark size={17} />
                {t(s.label)}
              </button>
            );
          })}
        </nav>
        <a href={websiteUrl('/docs', 'settings')} target="_blank" rel="noreferrer">
          {t('settings.nav.help')} ↗
        </a>
      </aside>
      <main key={section}>
        <div className="mars-caption-label">{t('settings.title')}</div>
        <h1>{t(active.label)}</h1>
        {active.render()}
      </main>
    </div>
  );
}
