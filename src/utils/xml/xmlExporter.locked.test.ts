// @vitest-environment jsdom
// An item the source marks translatable="false" is never translated and Android does not want it in a
// language file. It stays in the project and in the list, but every export path has to leave it out, and
// only when the file really is for another language.
import { describe, expect, it } from 'vitest';
import { parseAndroidXml } from '../xmlParser';
import { defaultExportOptions, filterProjectItems, generateAndroidXml } from './xmlExporter';
import { xmlForLanguage } from '../language/multiLang';
import { translatableItems } from '../items/translatable';
import { backupXml } from './backup';
import { applyQuickFilters, quickFilterCounts } from '../qa/quickFilters';
import type { TranslationProject } from '../../types';

const source = `<resources>
    <string name="app_name" translatable="false">Sample App</string>
    <string name="greeting">Hello</string>
    <plurals name="files" translatable="false">
        <item quantity="one">%d file</item>
        <item quantity="other">%d files</item>
    </plurals>
    <string-array name="planets" translatable="false">
        <item>Mercury</item>
        <item>Venus</item>
    </string-array>
    <string name="empty_locked" translatable="false" />
    <string name="bye">Bye</string>
</resources>
`;

const parsed = parseAndroidXml(source);
const items = parsed.items;

const projectBase = {
  rawSourceXml: source,
  resourcesAttributes: parsed.resourcesAttributes,
  indentStyle: parsed.indentStyle,
  itemIndentStyle: parsed.itemIndentStyle,
  items,
};

// Locked items are never translated, so their target stays empty, the way the app leaves them.
const translated = items.map((item) =>
  item.type === 'string' && item.translatable !== false
    ? { ...item, target: item.source ? `T:${item.source}` : '', status: 'translated' as const }
    : item
);

const LOCKED = ['app_name', 'files', 'planets', 'empty_locked'];

const expectNoLocked = (out: string) => {
  for (const name of LOCKED) expect(out, `${name} must not be in a language file`).not.toContain(`name="${name}"`);
};

describe('locked items in a language file', () => {
  it('leaves them out of the in-place path and keeps everything else byte for byte', () => {
    const out = generateAndroidXml(translated, defaultExportOptions, { ...projectBase, sourceLang: 'en', targetLang: 'ar' });
    expectNoLocked(out);
    // Everything that is not locked is exactly what the in-place path produced before.
    const withoutLocked = source
      .replace(/^.*name="app_name".*\n/gm, '')
      .replace(/^.*<plurals name="files"[\s\S]*?<\/plurals>\n/gm, '')
      .replace(/^.*<string-array name="planets"[\s\S]*?<\/string-array>\n/gm, '')
      .replace(/^.*name="empty_locked".*\n/gm, '')
      .replace('>Hello<', '>T:Hello<')
      .replace('>Bye<', '>T:Bye<');
    expect(out).toBe(withoutLocked);
  });

  it('leaves them out of the builder path', () => {
    const out = generateAndroidXml(translated, defaultExportOptions, {
      sourceLang: 'en',
      targetLang: 'ar',
      items,
    });
    expectNoLocked(out);
    expect(out).toContain('<string name="greeting">T:Hello</string>');
    expect(out).toContain('<string name="bye">T:Bye</string>');
  });

  it('keeps them when the file is for the source language', () => {
    const out = generateAndroidXml(translated, defaultExportOptions, { ...projectBase, sourceLang: 'en', targetLang: 'en' });
    for (const name of LOCKED) expect(out).toContain(`name="${name}"`);
    expect(out).toContain('<string name="app_name" translatable="false">Sample App</string>');
  });

  it('treats an unknown source language as a different one', () => {
    const out = generateAndroidXml(translated, defaultExportOptions, projectBase);
    expectNoLocked(out);
  });

  it('writes only the wrapper when every item is locked', () => {
    const allLocked = '<resources>\n    <string name="a" translatable="false">A</string>\n    <string name="b" translatable="false">B</string>\n</resources>\n';
    const p = parseAndroidXml(allLocked);
    const out = generateAndroidXml(p.items, defaultExportOptions, {
      rawSourceXml: allLocked,
      items: p.items,
      sourceLang: 'en',
      targetLang: 'ar',
    });
    // The in-place path keeps the file's own shape: nothing but the wrapper is left.
    expect(out).toBe('<resources>\n</resources>\n');
  });

  it('drops them from a multi-language ZIP even when the open language is the source', () => {
    const project = { ...projectBase, sourceLang: 'en', targetLang: 'en' } as unknown as TranslationProject;
    const out = xmlForLanguage(project, translated, 'fr');
    expectNoLocked(out);
    expect(out).toContain('T:Hello');
  });
});

describe('comments and the work copy', () => {
  const commented = `<resources>
    <!-- Branding, not translated -->
    <string name="app_name" translatable="false">Sample App</string>
    <!-- General actions -->
    <string name="greeting">Hello</string>
</resources>
`;
  const commentedParsed = parseAndroidXml(commented);
  const commentedItems = commentedParsed.items.map((item) =>
    item.name === 'greeting' ? { ...item, target: 'T:Hello', status: 'translated' as const } : item
  );

  it('takes the comment above a locked item with it in the in-place path', () => {
    const out = generateAndroidXml(commentedItems, defaultExportOptions, {
      rawSourceXml: commented,
      resourcesAttributes: commentedParsed.resourcesAttributes,
      indentStyle: commentedParsed.indentStyle,
      itemIndentStyle: commentedParsed.itemIndentStyle,
      items: commentedItems,
      sourceLang: 'en',
      targetLang: 'ar',
    });
    expect(out).not.toContain('Branding, not translated');
    expect(out).not.toContain('app_name');
    // The comment of the string that stays is untouched.
    expect(out).toContain('<!-- General actions -->');
    expect(out).toContain('<string name="greeting">T:Hello</string>');
  });

  it('keeps a comment that is separated from the item by a blank line', () => {
    const spaced = `<resources>
    <!-- File header -->

    <string name="app_name" translatable="false">Sample App</string>
    <string name="greeting">Hello</string>
</resources>
`;
    const p2 = parseAndroidXml(spaced);
    const out = generateAndroidXml(p2.items, defaultExportOptions, {
      rawSourceXml: spaced,
      items: p2.items,
      sourceLang: 'en',
      targetLang: 'ar',
    });
    expect(out).toContain('<!-- File header -->');
    expect(out).not.toContain('app_name');
  });

  it('never drags the lines below a shared-line comment into the drop', () => {
    // A comment that shares its line with something else used to make the comment pattern run past its own
    // `-->` to the next one, taking every line in between with it: two translatable strings vanished.
    const shared = `<resources>
    <!-- note --> tail
    <string name="keep1">One</string>
    <!-- locked -->
    <string name="app_name" translatable="false">Sample App</string>
    <string name="keep2">Two</string>
    <!-- locked2 --> tail2
    <string name="keep3">Three</string>
    <!-- locked3 -->
    <string name="other_locked" translatable="false">Other</string>
</resources>
`;
    const p3 = parseAndroidXml(shared);
    const items3 = p3.items.map((item) =>
      item.type === 'string' && item.translatable !== false
        ? { ...item, target: `T:${item.source}`, status: 'translated' as const }
        : item
    );
    const out = generateAndroidXml(items3, defaultExportOptions, {
      rawSourceXml: shared,
      resourcesAttributes: p3.resourcesAttributes,
      indentStyle: p3.indentStyle,
      itemIndentStyle: p3.itemIndentStyle,
      items: items3,
      sourceLang: 'en',
      targetLang: 'ar',
    });
    for (const name of ['keep1', 'keep2', 'keep3']) {
      expect(out, `${name} is translatable and must survive`).toContain(`name="${name}"`);
    }
    expect(out).not.toContain('app_name');
    expect(out).not.toContain('other_locked');
  });

  it('keeps the locked items in the work copy the banner saves', () => {
    const project = { ...projectBase, sourceLang: 'en', targetLang: 'ar' } as unknown as TranslationProject;
    const out = backupXml(project);
    for (const name of LOCKED) expect(out, `${name} belongs in a copy of the work`).toContain(`name="${name}"`);
  });

  it('compares the two languages case-insensitively, like itemsForLanguage', () => {
    const out = generateAndroidXml(translated, defaultExportOptions, { ...projectBase, sourceLang: 'EN', targetLang: 'en' });
    for (const name of LOCKED) expect(out).toContain(`name="${name}"`);
  });
});

describe('locked items in the counts', () => {
  it('stays out of the untranslated view', () => {
    const untranslated = filterProjectItems(items, 'untranslated');
    for (const name of LOCKED) expect(untranslated.map((i) => i.name)).not.toContain(name);
    expect(untranslated.map((i) => i.name).sort()).toEqual(['bye', 'greeting']);
  });

  it('stays out of the work total', () => {
    expect(translatableItems(items)).toHaveLength(2);
    expect(items).toHaveLength(6);
  });
});

describe('locked items in the quick filters', () => {
  it('never matches a status filter and adds nothing to its count', () => {
    const untranslated = applyQuickFilters(items, ['untranslated']);
    expect(untranslated.map((i) => i.name).sort()).toEqual(['bye', 'greeting']);

    const counts = quickFilterCounts(items);
    expect(counts.untranslated, 'the locked items are not waiting for work').toBe(2);
    expect(counts.translated).toBe(0);
  });
});
