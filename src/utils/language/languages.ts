import { getStoredItem, setStoredItem } from '../storage/storage';
export interface LanguageOption {
  code: string; // Android locale code (e.g., 'es', 'pt-rBR', 'zh-rCN')
  name: string; // English name (e.g., 'Spanish', 'Portuguese (Brazil)')
  nativeName: string; // Native name (e.g., 'Español', 'Português (Brasil)')
  androidDir: string; // e.g. 'values-es'
  isRtl?: boolean;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', androidDir: 'values-ar', isRtl: true },
  { code: 'es', name: 'Spanish', nativeName: 'Español', androidDir: 'values-es' },
  { code: 'fr', name: 'French', nativeName: 'Français', androidDir: 'values-fr' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', androidDir: 'values-de' },
  { code: 'pt-rBR', name: 'Portuguese (Brazil)', nativeName: 'Português (Brasil)', androidDir: 'values-pt-rBR' },
  { code: 'pt', name: 'Portuguese (Portugal)', nativeName: 'Português', androidDir: 'values-pt' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', androidDir: 'values-ja' },
  { code: 'zh-rCN', name: 'Chinese (Simplified)', nativeName: '简体中文', androidDir: 'values-zh-rCN' },
  { code: 'zh-rTW', name: 'Chinese (Traditional)', nativeName: '繁體中文', androidDir: 'values-zh-rTW' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', androidDir: 'values-it' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', androidDir: 'values-ru' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', androidDir: 'values-hi' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe', androidDir: 'values-tr' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski', androidDir: 'values-pl' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', androidDir: 'values-ko' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands', androidDir: 'values-nl' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia', androidDir: 'values-id' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', androidDir: 'values-vi' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', androidDir: 'values-th' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська', androidDir: 'values-uk' },
  { code: 'fa', name: 'Persian (Farsi)', nativeName: 'فارسی', androidDir: 'values-fa', isRtl: true },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית', androidDir: 'values-he', isRtl: true },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', androidDir: 'values-ur', isRtl: true },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska', androidDir: 'values-sv' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά', androidDir: 'values-el' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština', androidDir: 'values-cs' },
  { code: 'ro', name: 'Romanian', nativeName: 'Română', androidDir: 'values-ro' },
  { code: 'hu', name: 'Hungarian', nativeName: 'Magyar', androidDir: 'values-hu' },
  { code: 'da', name: 'Danish', nativeName: 'Dansk', androidDir: 'values-da' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi', androidDir: 'values-fi' },
  { code: 'no', name: 'Norwegian', nativeName: 'Norsk', androidDir: 'values-no' },
  { code: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu', androidDir: 'values-ms' },
];

export const ARABIC_LANGUAGE_NAMES: Record<string, string> = {
  ar: 'العربية',
  es: 'الإسبانية',
  fr: 'الفرنسية',
  de: 'الألمانية',
  'pt-rbr': 'البرتغالية (البرازيل)',
  pt: 'البرتغالية',
  ja: 'اليابانية',
  'zh-rcn': 'الصينية (المبسطة)',
  'zh-rtw': 'الصينية (التقليدية)',
  it: 'الإيطالية',
  ru: 'الروسية',
  hi: 'الهندية',
  tr: 'التركية',
  pl: 'البولندية',
  ko: 'الكورية',
  nl: 'الهولندية',
  id: 'الإندونيسية',
  vi: 'الفيتنامية',
  th: 'التايلاندية',
  uk: 'الأوكرانية',
  fa: 'الفارسية',
  he: 'العبرية',
  ur: 'الأردية',
  sv: 'السويدية',
  el: 'اليونانية',
  cs: 'التشيكية',
  ro: 'الرومانية',
  hu: 'المجرية',
  da: 'الدنماركية',
  fi: 'الفنلندية',
  no: 'النرويجية',
  ms: 'الملايوية',
  en: 'الإنجليزية',
};

export function getArabicLanguageName(code: string, fallbackName?: string): string {
  const normalized = (code || 'ar').toLowerCase();
  if (ARABIC_LANGUAGE_NAMES[normalized]) {
    return ARABIC_LANGUAGE_NAMES[normalized];
  }
  const base = normalized.split('-')[0];
  if (ARABIC_LANGUAGE_NAMES[base]) {
    return ARABIC_LANGUAGE_NAMES[base];
  }
  if (fallbackName && fallbackName.toLowerCase() === 'arabic') {
    return 'العربية';
  }
  return fallbackName || 'العربية';
}

export function getLanguageOption(code: string): LanguageOption {
  const found = [...SUPPORTED_LANGUAGES, ...getCustomTargetLocales()].find(
    (l) => l.code.toLowerCase() === code.toLowerCase()
  );
  if (found) return { ...found };

  return {
    code,
    name: code,
    nativeName: getArabicLanguageName(code, code),
    androidDir: `values-${code}`,
    isRtl: ['ar', 'fa', 'he', 'ur'].includes(code.toLowerCase()),
  };
}


const KEY = 'translator_custom_target_locales_v1';

export function normalizeLocaleCode(value: string): string {
  const code = value.trim().replace(/^values-/i, '');
  if (/^b\+[a-z]{2,3}(?:\+[a-z0-9]{2,8})*$/i.test(code)) return code;
  const match = /^([a-z]{2,3})(?:-(?:r)?([a-z]{2}|\d{3}))?$/i.exec(code);
  return match ? match[1].toLowerCase() + (match[2] ? `-r${match[2].toUpperCase()}` : '') : '';
}

export function getCustomTargetLocales(): LanguageOption[] {
  try {
    const raw: unknown = JSON.parse(getStoredItem(KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    const seen = new Set(SUPPORTED_LANGUAGES.map((l) => l.code.toLowerCase()));
    return raw.flatMap((entry) => {
      if (!entry || typeof entry.code !== 'string' || typeof entry.name !== 'string') return [];
      const code = normalizeLocaleCode(entry.code);
      const name = entry.name.trim();
      if (!code || !name || seen.has(code.toLowerCase())) return [];
      seen.add(code.toLowerCase());
      return [{ code, name, nativeName: name, androidDir: `values-${code}`, isRtl: /^(ar|fa|he|ur)(?:-|$)|^b\+(ar|fa|he|ur)(?:\+|$)/i.test(code) }];
    });
  } catch {
    return [];
  }
}

export function saveCustomTargetLocales(locales: LanguageOption[]): void {
  setStoredItem(KEY, JSON.stringify(locales));
}

/** A language name the user will recognise, in the UI language ('ar' gets the Arabic name). */
export function languageDisplayName(uiLang: string, code: string): string {
  return uiLang === 'ar' ? getArabicLanguageName(code) : SUPPORTED_LANGUAGES.find((l) => l.code === code)?.name || code;
}
