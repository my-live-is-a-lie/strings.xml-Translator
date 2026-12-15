export type StringType = 'string' | 'plural' | 'array';

export type TranslationStatus = 'untranslated' | 'translated' | 'needs_review';

export interface BaseResourceItem {
  id: string; // unique internal id
  name: string; // Android resource name attribute, e.g. "app_name"
  type: StringType;
  comment?: string; // Preceding XML comment <!-- ... -->
  rawComments?: string[]; // Exact raw comment contents preserving whitespace
  rawSourceInner?: string; // Exact raw inner XML from source file
  /** The source value was written inside double quotes: Android drops them, so the export has to put them back. */
  sourceQuoted?: boolean;
  translatable?: boolean; // translatable="false"
  formatted?: boolean; // formatted="false"
  order: number;
  translationSource?: 'ai' | 'manual'; // Tracks whether translated via AI/provider or manual input
  translationEngine?: string; // Which engine produced an AI suggestion (e.g. 'google', 'gemini', 'deepl')
  /** Set by "update source file": the string is new in that update, or its source text was changed. */
  sourceChange?: 'added' | 'changed';
  /** Old source text of a changed string, keyed by '' (string), plural quantity or array index. Dropped once the string is saved. */
  previousSources?: Record<string, string>;
}

export interface SingleStringItem extends BaseResourceItem {
  type: 'string';
  source: string; // English/base value
  target: string; // Translated value
  status: TranslationStatus;
}

export interface PluralQuantityItem {
  quantity: 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
  source: string;
  target: string;
  /** The source value was written inside double quotes (see BaseResourceItem.sourceQuoted). */
  sourceQuoted?: boolean;
  /**
   * True for a category the target language uses but the source has no form for, which the
   * editor adds empty (its `source` is a copy of the `other` form, kept as the reference to
   * translate from). The editor's character counter counts such a form only once it holds a
   * translation, so a copied source is never counted as source text.
   */
  added?: boolean;
}

export interface PluralStringItem extends BaseResourceItem {
  type: 'plural';
  items: PluralQuantityItem[];
  status: TranslationStatus;
}

export interface ArrayElementItem {
  index: number;
  source: string;
  target: string;
  /** The source value was written inside double quotes (see BaseResourceItem.sourceQuoted). */
  sourceQuoted?: boolean;
}

export interface ArrayStringItem extends BaseResourceItem {
  type: 'array';
  items: ArrayElementItem[];
  status: TranslationStatus;
}

export type ResourceItem = SingleStringItem | PluralStringItem | ArrayStringItem;

export interface TranslationProject {
  id: string;
  name: string; // e.g., "My Android App"
  sourceFileName: string; // e.g., "strings.xml"
  sourceLang: string; // e.g., "en"
  targetLang: string; // e.g., "es", "ar", "fr", "de"
  targetLocaleName: string; // e.g., "Spanish", "Arabic"
  items: ResourceItem[];
  rawSourceXml?: string; // Original source XML string for 1-to-1 export fidelity
  resourcesAttributes?: string; // Attributes on <resources ...> tag
  indentStyle?: string; // Indentation prefix for top-level tags (e.g. "" or "    ")
  itemIndentStyle?: string; // Indentation prefix for <item> tags inside plurals/arrays
  translationsByLang?: Record<string, ResourceItem[]>; // Cache per locale so switching doesn't lose data
  lastModified: number;
}

export type FilterStatus = 'all' | 'untranslated' | 'translated' | 'needs_review';

export type SourceFilter = 'all' | 'ai' | 'manual';

export interface StoredXmlFile {
  id: string; // Unique file ID
  name: string; // File name, e.g. "strings.xml" (editable / renameable)
  appName?: string; // App name found in app_name string resource
  importedAt: number; // Timestamp when imported
  lastModified: number; // Timestamp when last modified
  originalRawXml?: string; // Original XML string before any edits
  originalItems: ResourceItem[]; // Original items before any edits for reset capability
  project: TranslationProject; // Current translation project with all user edits
  hasUserEdits: boolean; // Flag indicating if changes were made
}

