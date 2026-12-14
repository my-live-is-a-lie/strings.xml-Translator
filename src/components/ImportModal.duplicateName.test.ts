// @vitest-environment jsdom
// Arabic counts its nouns by the number, so the duplicate-name sentence has to follow the count: the dual for
// two, the plural for three to ten, and the singular accusative for eleven and up. English keeps one sentence.
import { afterEach, describe, expect, it } from 'vitest';
import { localizeRepairIssue } from './ImportModal';
import { setActiveLanguage, tg } from '../i18n/i18n';
import type { RepairIssue } from '../utils/xml/xmlRepair';

const duplicate = (count: number): RepairIssue => ({
  id: `dup-${count}`,
  tier: 'review',
  category: 'duplicate-name',
  message: 'english fallback',
  stringName: 'greeting',
  resourceType: 'string',
  params: { count },
});

afterEach(() => setActiveLanguage('ar'));

describe('the duplicate-name warning in Arabic', () => {
  it('uses the dual for two', () => {
    setActiveLanguage('ar');
    expect(localizeRepairIssue(duplicate(2), tg)).toBe(
      'الاسم "greeting" مستخدم في عنصرين مختلفين — قد يؤدي هذا إلى ظهور العنصر الخاطئ عند استخدامه في التطبيق.'
    );
  });

  it('uses the plural for three to ten', () => {
    setActiveLanguage('ar');
    for (const n of [3, 5, 10]) {
      expect(localizeRepairIssue(duplicate(n), tg)).toBe(
        `الاسم "greeting" مستخدم في ${n} عناصر مختلفة — قد يؤدي هذا إلى ظهور العنصر الخاطئ عند استخدامه في التطبيق.`
      );
    }
  });

  it('uses the singular accusative for eleven and up', () => {
    setActiveLanguage('ar');
    for (const n of [11, 25]) {
      expect(localizeRepairIssue(duplicate(n), tg)).toBe(
        `الاسم "greeting" مستخدم في ${n} عنصرًا مختلفًا — قد يؤدي هذا إلى ظهور العنصر الخاطئ عند استخدامه في التطبيق.`
      );
    }
  });

  it('keeps one English sentence for every count', () => {
    setActiveLanguage('en');
    const english = '"greeting" is used by 2 different entries — this can make the wrong one show up when the app looks it up.';
    expect(localizeRepairIssue(duplicate(2), tg)).toBe(english);
    expect(localizeRepairIssue(duplicate(7), tg)).toBe(english.replace('2', '7'));
    expect(localizeRepairIssue(duplicate(14), tg)).toBe(english.replace('2', '14'));
  });
});
