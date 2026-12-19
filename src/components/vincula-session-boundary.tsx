'use client';
import { useEffect } from 'react';

/** Renew only after a protected request says the 12-hour Vincula gate expired.
 * No timer silently reloads a working inbox or interrupts a draft. */
export function VinculaSessionBoundary() {
  useEffect(() => {
    const original = window.fetch;
    let renewing = false;
    const wrapped: typeof window.fetch = async (...args) => {
      const response = await original(...args);
      if (!renewing && response.status === 401 && response.headers.get('x-vincula-session-required') === '1') {
        renewing = true;
        window.location.reload();
      }
      return response;
    };
    window.fetch = wrapped;
    return () => { if (window.fetch === wrapped) window.fetch = original; };
  }, []);
  return null;
}
