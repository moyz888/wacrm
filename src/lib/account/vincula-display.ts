// Presentation only: never use email shape to grant access or choose a tenant.
const managedAlias = /^crm-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}@sso\.vincula\.vip$/i;
export const VINCULA_ACCOUNT_LABEL = 'Cuenta de Vincula';
export const VINCULA_ACCOUNT_ACCESS = 'El acceso se administra desde tu cuenta de Vincula.';

export function isVinculaManagedEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && managedAlias.test(email.trim());
}

export function accountEmailDisplay(email: string | null | undefined): string {
  return isVinculaManagedEmail(email) ? VINCULA_ACCOUNT_LABEL : email || '';
}
