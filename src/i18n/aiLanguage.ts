import type { Locale } from './I18nProvider';

const STORAGE_KEY = 'topc_learn_locale';

/** Payload to send with every AI edge-function invoke. Defaults to Chinese. */
export function getAiLanguagePayload(): { language: Locale; languageName: string } {
  const saved =
    typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
  const language: Locale = saved === 'en' ? 'en' : 'zh';
  return {
    language,
    languageName: language === 'zh' ? 'Chinese' : 'English',
  };
}
