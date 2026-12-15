/**
 * The engine stack behind a translation, behind one import boundary.
 *
 * `translator` loads this the first time a translation, a suggestion or a batch prewarm is asked for, so
 * drawing the app does not fetch any of it: the file list, the editor shell and the provider settings are
 * readable without an engine in memory.
 */
export { glossaryMatch, isEchoReply, normalizeEngineReply, translateSingleSegment } from './translatorEngines';
export { GEMINI_BATCH_MAX_CHARS, GEMINI_BATCH_MAX_TEXTS, geminiTranslateBatch } from './geminiBatch';
export { POLLUTED_RESULT, runBatchGroups, selectBatchable, splitIntoBatches } from './batchCore';
export { hasMultilineIcuBlock, validatePlaceholders } from '../qa/placeholderCheck';
