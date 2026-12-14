import { tg } from '../../i18n/i18n';
import type { TranslationProviderConfig } from '../../utils/translation/translator';

/**
 * The name shown for a provider: the built-in free engines have their own Arabic name, everything else
 * keeps the name it was saved with.
 *
 * It lives on its own because the header labels the active provider on every render, while the settings
 * panel that owns the rest of the provider UI is only opened on demand: keeping this here lets that panel
 * load separately.
 */
export function getProviderDisplayName(prov: TranslationProviderConfig | undefined, isAr: boolean): string {
  if (!prov) return tg('google_translate');
  if (!isAr || !prov.isBuiltIn) return prov.name;
  if (prov.id === 'google') return 'ترجمة جوجل';
  if (prov.id === 'mymemory') return 'ذاكرة الترجمة (MyMemory)';
  return prov.name;
}
