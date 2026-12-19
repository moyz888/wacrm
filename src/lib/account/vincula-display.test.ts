import { describe, expect, it } from 'vitest';
import { accountEmailDisplay, isVinculaManagedEmail, VINCULA_ACCOUNT_LABEL } from './vincula-display';

describe('Vincula account presentation', () => {
  it('hides only the generated internal identity address', () => {
    const generated = 'crm-cc3fbc5d-7cc5-4a18-b514-de35fd3d9462@sso.vincula.vip';
    expect(isVinculaManagedEmail(generated)).toBe(true);
    expect(accountEmailDisplay(generated)).toBe(VINCULA_ACCOUNT_LABEL);
    expect(accountEmailDisplay(generated.toUpperCase())).toBe(VINCULA_ACCOUNT_LABEL);
    expect(accountEmailDisplay(' ' + generated + ' ')).toBe(VINCULA_ACCOUNT_LABEL);
  });

  it('preserves real account emails and lookalike addresses exactly', () => {
    for (const email of ['Guiapub@example.com', 'persona@gmail.com', 'persona@sso.vincula.vip',
      'crm-customer@sso.vincula.vip', 'crm-cc3fbc5d-7cc5-4a18-b514-de35fd3d9462@sso.vincula.vip.evil.test']) {
      expect(isVinculaManagedEmail(email)).toBe(false);
      expect(accountEmailDisplay(email)).toBe(email);
    }
    expect(accountEmailDisplay(null)).toBe('');
    expect(accountEmailDisplay(undefined)).toBe('');
  });
});
