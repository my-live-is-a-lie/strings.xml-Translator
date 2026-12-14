import type { TranslationProject } from '../../types';
import { defaultExportOptions, generateAndroidXml } from './xmlExporter';

/**
 * The XML the banner's "save a copy" writes. It is a backup of the work, not a language file, so the items
 * the source locks with translatable="false" stay in it.
 */
export function backupXml(project: TranslationProject): string {
  return generateAndroidXml(project.items, { ...defaultExportOptions, keepLockedItems: true }, project);
}
