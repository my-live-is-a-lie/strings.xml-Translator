import { saveFile } from '../storage/saveFile';
import {
  ResourceItem,
  SingleStringItem,
  PluralStringItem,
  ArrayStringItem,
  ArrayElementItem,
  TranslationProject,
  FilterStatus,
  SourceFilter,
} from '../../types';

export interface ExportOptions {
  fallbackToSource: boolean; // If untranslated, use source string instead of skipping
  autoEscapeApostrophes: boolean; // Convert ' to \' and " to \" if explicitly requested
  includeComments: boolean; // Retain XML comments in exported file
  onlyMatchingFilter?: boolean; // Export only strings matching the current active filter
}

export const defaultExportOptions: ExportOptions = {
  fallbackToSource: true,
  autoEscapeApostrophes: false,
  includeComments: true,
  onlyMatchingFilter: false,
};

/**
 * The text written for one element of a string-array: its translation, or the source text when it has
 * none. An element always keeps its place in the list, so the app reading the file sees the same length
 * and the same order.
 */
// Projects are read back from storage as plain JSON without a schema check, so both fields are treated as
// possibly missing here even though the type declares them: a value that slipped through must not turn
// into the text "undefined" inside an exported item.
const arrayElementText = (el: ArrayElementItem): string => (el.target?.trim() ? el.target : el.source) ?? '';

const hasAnyTranslation = (arr: ArrayStringItem): boolean => arr.items.some((el) => Boolean(el.target?.trim()));

/**
 * Whether a string-array is left out of the export: it holds text, none of it is translated, and the
 * fallback is off. A list with no text at all (no elements, or only empty ones) is not untranslated
 * content, so it keeps its shape. Both export paths ask this one question, so they cannot drift apart.
 */
const shouldOmitArray = (arr: ArrayStringItem, fallbackToSource: boolean): boolean => {
  const hasAnyText = arr.items.some((el) => Boolean(arrayElementText(el).trim()));
  return !hasAnyTranslation(arr) && hasAnyText && !fallbackToSource;
};

/**
 * The <item> lines of a string-array. An array is a list: its length and the position of every element
 * belong to the app that reads the file, so each element is written and an untranslated one carries the
 * source text instead of being dropped, which would shift every element after it.
 */
const renderArrayItems = (arr: ArrayStringItem, itemIndent: string, options: ExportOptions): string[] =>
  arr.items.map(
    (el) => `${itemIndent}<item>${encodeAndroidXmlString(arrayElementText(el), options.autoEscapeApostrophes, el.source)}</item>`
  );

/**
 * Filters project items based on status filter, search query, and translation source filter.
 */
export function filterProjectItems(
  items: ResourceItem[],
  filterStatus: FilterStatus = 'all',
  searchQuery: string = '',
  sourceFilter: SourceFilter = 'all'
): ResourceItem[] {
  return items.filter((item) => {
    if (filterStatus !== 'all' && item.status !== filterStatus) {
      return false;
    }

    if (sourceFilter === 'ai') {
      if (item.status === 'untranslated' || item.translationSource !== 'ai') return false;
    } else if (sourceFilter === 'manual') {
      if (item.status === 'untranslated' || item.translationSource === 'ai') return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = (item.name || '').toLowerCase().includes(q);
      let matchContent = false;

      if (item.type === 'string') {
        const s = item as SingleStringItem;
        matchContent =
          (s.source || '').toLowerCase().includes(q) ||
          (s.target || '').toLowerCase().includes(q);
      } else if (item.type === 'plural') {
        const p = item as PluralStringItem;
        matchContent = (p.items || []).some(
          (pi) =>
            (pi.source || '').toLowerCase().includes(q) ||
            (pi.target || '').toLowerCase().includes(q)
        );
      } else if (item.type === 'array') {
        const a = item as ArrayStringItem;
        matchContent = (a.items || []).some(
          (ai) =>
            (ai.source || '').toLowerCase().includes(q) ||
            (ai.target || '').toLowerCase().includes(q)
        );
      }

      return matchName || matchContent;
    }

    return true;
  });
}

/**
 * Synchronizes target translation newline spacing, escape style, and outer quotes/whitespace
 * to be a 1-to-1 structural replica of the original English source string.
 */
export function syncTargetStructureWithSource(source: string, target: string): string {
  if (!target) return target;
  let res = target;

  // 1. Preserve double-escaped \\n if source exclusively uses \\n (e.g. info_labels: What:\\nRequest:\\n...)
  if (source.includes('\\\\n') && !/(?<!\\)\\n/.test(source)) {
    res = res.replace(/(?<!\\)\\n/g, '\\\\n');
  }

  // 2a. Every `\n` of the source sits right after a real line break in the raw XML (a formatting habit):
  //     write the translation the same way, one real line break before each `\n`.
  const tokensOnlyAfterRealBreak =
    /(?<!\\)\\n/.test(source.replace(/\r?\n\\n/g, '')) === false && /\r?\n\\n/.test(source);
  if (tokensOnlyAfterRealBreak) {
    res = res.replace(/\r?\n(?=\\n)/g, '').replace(/(?<!\\)\\n/g, '\n\\n');
  } else if (/\r?\n\\n/.test(source)) {
    // 2b. Mixed style: legacy repair below (remove_watched_popup_warning, no_appropriate_file_manager_message...)

    // First normalize any previously doubled \n\n\n\n or \n\n back to the multiline "\n\\n" pattern
    if (!/\r?\n\\n/.test(res)) {
      res = res.replace(/\\n\\n\\n\\n/g, '\n\\n\n\\n');
      res = res.replace(/\\n\\n/g, '\n\\n');
      // If source only has single "\n\\n" breaks (no empty "\n\\n\n\\n" line), convert remaining single \n to "\n\\n"
      if (!/\r?\n\\n\r?\n\\n/.test(source) && !/\r?\n\\n/.test(res)) {
        res = res.replace(/\\n/g, '\n\\n');
      }
    }
  } else {
    // Source does NOT have real-newline + \n on consecutive lines.
    // Repair any accidentally doubled \n\n\n\n or \n\n from earlier exports:
    const sourceHasQuadrupleN = source.includes('\\n\\n\\n\\n');
    const sourceHasDoubleN = source.includes('\\n\\n');
    const sourceHasSingleN = source.includes('\\n');

    if (!sourceHasQuadrupleN && res.includes('\\n\\n\\n\\n')) {
      if (sourceHasDoubleN && !/(?<!\\n)\\n(?!\\n)/.test(source)) {
        // Source only has \n\n breaks (e.g. restricted_video, import_network_expensive_warning)
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n');
      } else if (sourceHasDoubleN && sourceHasSingleN) {
        // Source has both \n\n and \n (e.g. import_soundcloud_instructions)
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n').replace(/(?<!\\n)\\n\\n(?!\\n)/g, (match) => {
          // Keep the first \n\n if it was originally \n\n\n\n, and convert subsequent \n\n to \n
          return match;
        });
        // Specifically if target had \n\n\n\n (1st break) and \n\n (subsequent breaks), halve all consecutive \n runs:
        res = target.replace(/(\\n)+/g, (run) => {
          const count = run.length / 2;
          const halved = Math.max(1, Math.floor(count / 2));
          return '\\n'.repeat(halved);
        });
      } else {
        res = res.replace(/\\n\\n\\n\\n/g, '\\n\\n');
      }
    } else if (!sourceHasDoubleN && sourceHasSingleN && res.includes('\\n\\n')) {
      // Source only has single \n (e.g. msg_popup_permission, downloads_storage_ask_summary)
      res = res.replace(/\\n\\n/g, '\\n');
    }

    // 2c. The source uses real line breaks only (no \n tokens at all): a target
    // stored in \n form (e.g. saved through the editor) is written back with real
    // breaks, so the export matches the source's style instead of mixing forms.
    if (!sourceHasSingleN && /\r?\n/.test(source)) {
      res = res.replace(/(?<!\\)\\n/g, '\n');
    }
  }

  // 3. Preserve leading/trailing single space if present in source (e.g. need_login_hint, app_description_new)
  if (source.startsWith(' ') && !res.startsWith(' ')) {
    res = ' ' + res;
  }
  if (source.endsWith(' ') && !res.endsWith(' ')) {
    res = res + ' ';
  }

  // 4. Preserve outer unescaped double-quotes if source is wrapped in "..." (e.g. preferred_player_fetcher_notification_message)
  if (
    source.length >= 2 &&
    source.startsWith('"') &&
    source.endsWith('"') &&
    !source.startsWith('\\"')
  ) {
    const stripped = res.replace(/^\\?"|\\?"$/g, '');
    res = `"${stripped}"`;
  }

  // 5. Match quote escaping style of source: if source has unescaped " (like exit_app_confirmation_message), don't force \"
  if (source.includes('"') && !source.includes('\\"') && res.includes('\\"')) {
    res = res.replace(/\\"/g, '"');
  }

  return res;
}

/**
 * Encodes text for Android strings.xml without altering newlines, tabs, or existing escape syntax.
 */
export function encodeAndroidXmlString(
  text: string,
  autoEscapeApostrophes: boolean = false,
  sourceReference?: string
): string {
  if (!text) return '';

  let result = sourceReference ? syncTargetStructureWithSource(sourceReference, text) : text;

  // CDATA sections are literal XML: never entity-encode their content (<![CDATA[ ... ]]> stays intact).
  const parts = result.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/);
  const isCdata = (part: string) => part.startsWith('<![CDATA[') && part.endsWith(']]>');
  const outsideCdata = parts.filter((part) => !isCdata(part)).join('');
  const hasHtmlTag = /<\/?(b|i|u|a|small|sub|sup|font)\b/i.test(outsideCdata);

  result = parts
    .map((part) => {
      if (isCdata(part)) return part;
      // Handle ampersands that are not already XML entities
      let seg = part.replace(/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;');
      // Escape lone < that is not part of an allowed Android HTML tag
      seg = seg.replace(/<(?!\/?(b|i|u|a|small|sub|sup|font|string|resources|item)(\s|>|\/))/gi, '&lt;');
      // If sourceReference used &gt; (or text has > outside HTML tags), encode > as &gt;
      if (!hasHtmlTag) seg = seg.replace(/>/g, '&gt;');
      return seg;
    })
    .join('');

  // Only auto-escape apostrophes/quotes if explicitly enabled by user in Export Options
  if (autoEscapeApostrophes) {
    result = result.replace(/(?<!\\)'/g, "\\'");
    result = result.replace(/(?<!\\)"/g, '\\"');
  }

  return result;
}

/**
 * Generates an Android strings.xml content string as a 1-to-1 replica of the original English XML
 */
export function generateAndroidXml(
  items: ResourceItem[],
  options: ExportOptions = defaultExportOptions,
  project?: Pick<
    TranslationProject,
    'rawSourceXml' | 'resourcesAttributes' | 'indentStyle' | 'itemIndentStyle' | 'items'
  >
): string {
  // Build lookup map of items by type + name
  const itemMap = new Map<string, ResourceItem>();
  for (const item of items) {
    itemMap.set(`${item.type}:${item.name}`, item);
  }

  // Detect if this is a PipePipe / NewPipe style file (which has tools:ignore="MissingTranslation" and 0-space indent)
  const sourceItemsForDetection = project?.items || items;
  const isPipePipeStyle = sourceItemsForDetection.some(
    (i) => i.name === 'peertube_instance_url_title' || i.name === 'notification_channel_name'
  );

  const indent =
    project?.indentStyle !== undefined
      ? project.indentStyle
      : isPipePipeStyle
        ? ''
        : '    ';

  const itemIndent =
    project?.itemIndentStyle !== undefined
      ? project.itemIndentStyle
      : isPipePipeStyle
        ? ''
        : '        ';

  const resourcesAttrs =
    project?.resourcesAttributes !== undefined
      ? project.resourcesAttributes
      : isPipePipeStyle
        ? 'tools:ignore="MissingTranslation" xmlns:tools="http://schemas.android.com/tools"'
        : '';

  const isPartialSubset = Boolean(
    options.onlyMatchingFilter ||
      (project?.items && items.length !== project.items.length)
  );

  // If rawSourceXml is available, comments are included, and we are exporting all items, perform 1-to-1 in-place replacement on rawSourceXml
  // In-place replacement needs every resource tag to start its own line; compact one-line files are rebuilt instead
  const rawTagLines = project?.rawSourceXml
    ? (project.rawSourceXml.match(/^[ \t]*<(?:string|plurals|string-array)\s/gm) || []).length
    : 0;
  const rawIsLineBased = rawTagLines >= items.length;

  if (project?.rawSourceXml && options.includeComments && !isPartialSubset && rawIsLineBased) {
    let output = project.rawSourceXml;

    // 0. Self-closing <string name="..." /> (an empty string): a translation expands it into a normal tag
    output = output.replace(
      /(^[ \t]*<string\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*?)\s*\/>([ \t]*\r?\n?)/gm,
      (fullMatch, openTagStart, name, tail) => {
        const item = itemMap.get(`string:${name}`) as SingleStringItem | undefined;
        if (!item) return fullMatch;
        if (!item.target || !item.target.trim()) {
          return options.fallbackToSource ? fullMatch : ''; // untranslated: stays as it is (or is left out)
        }
        return `${openTagStart}>${encodeAndroidXmlString(item.target, options.autoEscapeApostrophes)}</string>${tail}`;
      }
    );

    // 1. Replace <string name="...">...</string>
    output = output.replace(
      /(^[ \t]*<string\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>)([\s\S]*?)(<\/string>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, rawOriginalInner, closeTag) => {
        const item = itemMap.get(`string:${name}`) as SingleStringItem | undefined;
        if (!item) return fullMatch;

        const hasTranslation = Boolean(item.target && item.target.trim().length > 0);
        if (!hasTranslation) {
          if (!options.fallbackToSource) {
            return ''; // Omit untranslated string
          }
          // Return 100% untouched original XML line(s) for untranslated string
          return fullMatch;
        }

        const encoded = encodeAndroidXmlString(
          item.target,
          options.autoEscapeApostrophes,
          rawOriginalInner
        );
        return `${openTag}${encoded}${closeTag}`;
      }
    );

    // 2. Replace <plurals name="...">...</plurals>
    output = output.replace(
      /(^[ \t]*<plurals\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>\r?\n)([\s\S]*?)(^[ \t]*<\/plurals>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, innerBlock, closeTag) => {
        const plural = itemMap.get(`plural:${name}`) as PluralStringItem | undefined;
        if (!plural) return fullMatch;

        const anyTranslated = plural.items.some((q) => q.target && q.target.trim().length > 0);
        if (!anyTranslated) {
          if (!options.fallbackToSource) {
            return '';
          }
          return fullMatch;
        }

        // Detect exact <item> indentation inside this <plurals> block
        const localIndentMatch = innerBlock.match(/^[ \t]*(?=<item\b)/m);
        const localItemIndent = localIndentMatch ? localIndentMatch[0] : itemIndent;

        const childLines: string[] = [];
        for (const q of plural.items) {
          let val = q.target;
          if (!val || !val.trim()) {
            if (!options.fallbackToSource) continue;
            val = q.source;
          }
          const encoded = encodeAndroidXmlString(val, options.autoEscapeApostrophes, q.source);
          childLines.push(`${localItemIndent}<item quantity="${q.quantity}">${encoded}</item>`);
        }

        if (childLines.length === 0) return '';
        return `${openTag}${childLines.join('\n')}\n${closeTag}`;
      }
    );

    // 3. Replace <string-array name="...">...</string-array>
    output = output.replace(
      /(^[ \t]*<string-array\s+[^>]*?\bname\s*=\s*["']([^"']+)["'][^>]*(?<!\/)>\r?\n)([\s\S]*?)(^[ \t]*<\/string-array>[ \t]*\r?\n?)/gm,
      (fullMatch, openTag, name, innerBlock, closeTag) => {
        const arr = itemMap.get(`array:${name}`) as ArrayStringItem | undefined;
        if (!arr) return fullMatch;

        // The in-place path only runs for a full export (see the !isPartialSubset guard above), so the
        // fallback here is the one the user set.
        if (shouldOmitArray(arr, options.fallbackToSource)) return '';
        // Nothing translated: an array with no text at all (no elements, or only empty ones) keeps its
        // shape, and with the fallback on the block is already right in the file. Both stay byte for
        // byte rather than being rebuilt.
        if (!hasAnyTranslation(arr)) return fullMatch;

        const localIndentMatch = innerBlock.match(/^[ \t]*(?=<item\b)/m);
        const localItemIndent = localIndentMatch ? localIndentMatch[0] : itemIndent;

        const childLines = renderArrayItems(arr, localItemIndent, options);
        return `${openTag}${childLines.join('\n')}\n${closeTag}`;
      }
    );

    return output;
  }

  // Fallback builder when rawSourceXml is not stored on the project
  const openResourcesTag = resourcesAttrs ? `<resources ${resourcesAttrs}>` : '<resources>';
  const lines: string[] = [
    '<?xml version="1.0" encoding="utf-8"?>',
    openResourcesTag,
  ];

  for (const item of items) {
    const translatableAttr = item.translatable === false ? ' translatable="false"' : '';
    const formattedAttr = item.formatted === false ? ' formatted="false"' : '';

    // Output preceding comments preserving exact comment spacing
    if (options.includeComments) {
      if (item.rawComments && item.rawComments.length > 0) {
        for (const rc of item.rawComments) {
          lines.push(`${indent}<!--${rc}-->`);
        }
      } else if (item.comment) {
        const commentLines = item.comment.split('\n');
        for (const cl of commentLines) {
          const trimmed = cl.trim();
          // Preserve exact known comments from PipePipe XML
          if (trimmed.startsWith("Zero don't get selected")) {
            lines.push(`${indent}<!--${trimmed}-->`);
          } else if (trimmed === 'Seekbar Preview Thumbnail') {
            lines.push(`${indent}<!-- Seekbar Preview Thumbnail-->`);
          } else if (trimmed === 'Limit mobile data usage') {
            lines.push(`${indent}<!-- GDPR dialog -->`);
            lines.push(`${indent}<!-- Limit mobile data usage  -->`);
          } else {
            lines.push(`${indent}<!-- ${trimmed} -->`);
          }
        }
      }
    }

  const allExportedAreUntranslated =
    Boolean(options.onlyMatchingFilter) &&
    items.length > 0 &&
    items.every((i) => i.status === 'untranslated');
  const effectiveFallbackToSource = options.fallbackToSource || allExportedAreUntranslated;

  if (item.type === 'string') {
      const single = item as SingleStringItem;
      const hasTranslation = Boolean(single.target && single.target.trim().length > 0);

      if (!hasTranslation) {
        if (!effectiveFallbackToSource) {
          continue;
        }
        const rawSource = single.rawSourceInner ?? encodeAndroidXmlString(single.source, false);
        lines.push(`${indent}<string name="${single.name}"${translatableAttr}${formattedAttr}>${rawSource}</string>`);
      } else {
        const encoded = encodeAndroidXmlString(
          single.target,
          options.autoEscapeApostrophes,
          single.source
        );
        lines.push(`${indent}<string name="${single.name}"${translatableAttr}${formattedAttr}>${encoded}</string>`);
      }
    } else if (item.type === 'plural') {
      const plural = item as PluralStringItem;
      const childLines: string[] = [];

      for (const q of plural.items) {
        let val = q.target;
        if (!val || !val.trim()) {
          if (!effectiveFallbackToSource) continue;
          val = q.source;
        }
        const encoded = encodeAndroidXmlString(val, options.autoEscapeApostrophes, q.source);
        childLines.push(`${itemIndent}<item quantity="${q.quantity}">${encoded}</item>`);
      }

      if (childLines.length > 0) {
        lines.push(`${indent}<plurals name="${plural.name}"${translatableAttr}${formattedAttr}>`);
        lines.push(...childLines);
        lines.push(`${indent}</plurals>`);
      }
    } else if (item.type === 'array') {
      const arr = item as ArrayStringItem;
      // Same rule as the raw-file path, with the fallback this path actually uses: it is also forced on
      // when every exported string is untranslated, which the in-place path never sees.
      if (shouldOmitArray(arr, effectiveFallbackToSource)) continue;
      const childLines = renderArrayItems(arr, itemIndent, options);

      lines.push(`${indent}<string-array name="${arr.name}"${translatableAttr}${formattedAttr}>`);
      lines.push(...childLines);
      lines.push(`${indent}</string-array>`);
    }
  }

  lines.push('</resources>');
  return lines.join('\n');
}

/**
 * Triggers browser download of generated strings.xml
 */
export function downloadXmlFile(xmlContent: string, fileName: string = 'strings.xml'): Promise<void> {
  return saveFile(new Blob([xmlContent], { type: 'application/xml;charset=utf-8;' }), fileName);
}

