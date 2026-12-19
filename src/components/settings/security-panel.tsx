'use client';

import { SessionsCard } from './sessions-card';
import { SettingsPanelHead } from './settings-panel-head';
import { useTranslations } from 'next-intl';
import { VINCULA_ACCOUNT_ACCESS } from '@/lib/account/vincula-display';

/**
 * Vincula manages account access; this section keeps device/session controls.
 */
export function SecurityPanel() {
  const t = useTranslations('Settings.security');
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={VINCULA_ACCOUNT_ACCESS}
      />
      <div className="space-y-4">
        <SessionsCard />
      </div>
    </section>
  );
}
