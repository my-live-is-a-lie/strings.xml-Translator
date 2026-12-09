import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { isolateRuns, tokenizeXml, tokenizeXmlLines } from './HighlightedXml';

const samples = [
  '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="a">قيمة %1$s رقم 5</string>\n</resources>\n',
  '<!-- a comment -->\n<string name=\'x\' translatable="false"><![CDATA[<b>raw</b>]]></string>',
  '<string name="a">Tom &amp; Jerry &#8230; &#x2026;</string>',
  '<string name="unterminated',
  '<string name=>text</string>',
  '<string flag>x</string>',
  '</string',
  '<!-- never closed',
  '<?xml never closed',
  'plain text with no tags',
  '',
];

describe('tokenizeXml', () => {
  it.each(samples)('gives back exactly the characters it was given: %j', (xml) => {
    expect(tokenizeXml(xml).map((t) => t.value).join('')).toBe(xml);
  });
});

describe('tokenizeXmlLines', () => {
  it.each(samples)('has the same line count as split("\\n") and the same text per line: %j', (xml) => {
    const lines = tokenizeXmlLines(xml);
    const expected = xml.split('\n');
    expect(lines).toHaveLength(expected.length);
    expect(lines.map((tokens) => tokens.map((t) => t.value).join(''))).toEqual(expected);
  });
});

describe('isolateRuns', () => {
  // A value with nothing technical in it is already one run. Answering with the string itself,
  // rather than a fragment wrapped around it, is what keeps a row's mount cheap: a window of a
  // hundred rows calls this once per text token, and most of his Arabic values carry no Latin.
  it('answers text with no technical run as the string itself', () => {
    expect(isolateRuns('عنصر نائب مفقود', 'k')).toEqual(['عنصر نائب مفقود']);
  });

  it('still isolates a placeholder and a Latin word', () => {
    const html = renderToStaticMarkup(<>{isolateRuns('قيمة %1$s و App', 'k')}</>);
    expect(html).toContain('<span class="bidi-iso">%1$s</span>');
    expect(html).toContain('<span class="bidi-iso">App</span>');
  });

  it('adds only wrappers: the visible text is unchanged', () => {
    const text = 'قيمة %1$s و%d و App و &amp; و &#8230;';
    const html = renderToStaticMarkup(<>{isolateRuns(text, 'k')}</>);
    // renderToStaticMarkup escapes the "&" of the entities in the text, so undo that before comparing.
    expect(html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&')).toBe(text);
  });
});
