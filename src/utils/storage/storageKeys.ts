// The storage keys, in one place, so the save warning and the modules that write the keys cannot drift apart.
//
// A key belongs in WORK_KEY_NAMES or WORK_KEY_PREFIXES when losing it loses work the user did: the project on
// screen, the list of saved files, and the body of each saved file. Everything else the storage layer keeps -
// the recents list, which file was open, the translation cache, the switches, the dismissed-banner flags, and
// every setting under `app_` - can be rebuilt or chosen again, so a failed write of it stays quiet.

export const PROJECT_STORAGE_KEY = 'android_strings_translator_project_v1';
export const RECENT_PROJECTS_STORAGE_KEY = 'android_strings_translator_recents_v1';
export const SAVED_FILES_STORAGE_KEY = 'android_strings_saved_xml_files_v1';
export const ACTIVE_FILE_STORAGE_KEY = 'android_strings_active_file_id_v1';
export const FILE_BODY_PREFIX = 'android_strings_file_body_v1:';

/** The work keys that are written whole. A new one has to be added here, or its failures stay silent. */
export const WORK_KEY_NAMES = new Set<string>([PROJECT_STORAGE_KEY, SAVED_FILES_STORAGE_KEY]);

/** The work keys that carry a variable suffix. */
export const WORK_KEY_PREFIXES: readonly string[] = [FILE_BODY_PREFIX];

/** Whether losing this key would lose work the user did, rather than a preference or a cache. */
export function isWorkKey(key: string): boolean {
  return WORK_KEY_NAMES.has(key) || WORK_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}
