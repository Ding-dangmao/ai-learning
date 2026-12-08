export type AiLocale = 'zh' | 'en';

export interface LanguageOptions {
  language: AiLocale;
  languageName: string;
  instruction: string;
}

/** Default AI output language is Chinese unless explicitly set to English. */
export function resolveLanguage(input?: {
  language?: string | null;
  languageName?: string | null;
}): LanguageOptions {
  const language: AiLocale = input?.language === 'en' ? 'en' : 'zh';
  const languageName =
    input?.languageName ||
    (language === 'zh' ? 'Chinese' : 'English');
  const instruction =
    language === 'zh'
      ? 'Language requirement: Write ALL human-readable content in Chinese (简体中文). Keep JSON keys, code, and technical identifiers in English when returning structured data.'
      : 'Language requirement: Write ALL human-readable content in English. Keep JSON keys in English when returning structured data.';

  return { language, languageName, instruction };
}

export function injectLanguageIntoMessages<
  T extends { role: string; content: string }
>(messages: T[], instruction: string): T[] {
  const msgs = messages.map((m) => ({ ...m }));
  const sysIdx = msgs.findIndex((m) => m.role === 'system');
  if (sysIdx >= 0) {
    msgs[sysIdx] = {
      ...msgs[sysIdx],
      content: `${msgs[sysIdx].content}\n\n${instruction}`,
    };
  } else {
    msgs.unshift({ role: 'system', content: instruction } as T);
  }
  return msgs;
}
