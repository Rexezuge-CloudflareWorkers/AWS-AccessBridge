import { bundlesByTag, createSpaI18n } from '@rexezuge/web/i18n';
import en from './locales/en/translation.json';

export const SUPPORTED_LANGUAGES = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'ja', 'zh-CN', 'zh-TW', 'ko'] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

/**
 * The SPA's i18n runtime: the kit owns detection (account preference, then the stored choice, then the browser, then
 * English), lazy bundle loading and the instance; this file only says which languages exist and where their bundles are.
 */
export const spaI18n = createSpaI18n({
  supported: SUPPORTED_LANGUAGES,
  fallback: 'en',
  resources: { en },
  // English is eager (above), so it is left out of the lazy set: a loader for it would be a dynamic import of a module
  // that is already statically imported, which the bundler reports and cannot split.
  loaders: bundlesByTag(import.meta.glob(['./locales/*/translation.json', '!./locales/en/translation.json'])),
  storageKey: 'aws-access-bridge-lng',
});
