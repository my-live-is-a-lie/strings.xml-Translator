// The source text with its placeholders, tags and line breaks drawn as chips: tapping a chip inserts it at
// the caret of the field being edited. It shows what it is given and calls back, so the editor's own file
// stays shorter without the markup changing.
import React from 'react';

export type SourceHighlightTarget =
  | { fieldType: 'plural'; quantity: string }
  | { fieldType: 'array'; index: number };

export const SourceHighlights: React.FC<{
  text: string;
  targetField?: SourceHighlightTarget;
  t: (key: string, ...args: unknown[]) => string;
  onInsert: (text: string, targetField?: SourceHighlightTarget) => void;
}> = ({ text, targetField, t, onInsert }) => {
  if (!text) {
    return <span data-i18n className="italic text-slate-500">{t('empty_string')}</span>;
  }

  const tokenRegex = /(%(?:\d+\$)?[+# 0,-]*\d*(?:\.\d+)?[bcdefgopsx%]|\\\\[nt]|\\[nt]|\{[a-zA-Z0-9_-]+(?:\s*,\s*[a-zA-Z]+(?:\s*,\s*[^{}]+?)?)?\}|<\/?[a-zA-Z][^>]*>)/gi;
  // a real line break right before a `\n` in the raw XML is only formatting
  const parts = text.replace(/\r?\n(?=\\n)/g, '').split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;
    if (part === '\\n') {
      // a line break: shown as the ↵ mark followed by the break itself (like Weblate); tapping it adds one at the caret
      return (
        <React.Fragment key={idx}>
          <span
            role="button"
            tabIndex={0}
            dir="ltr"
            title={t('tap_to_insert_at_cursor')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onInsert('\n', targetField);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onInsert('\n', targetField);
              }
            }}
            className="inline-block mx-[1px] px-[3px] rounded-[2px] text-[#9aa4b2] dark:text-slate-300 cursor-pointer select-none leading-tight align-baseline"
            style={{ outline: '1px dotted #FF1E1E', outlineOffset: '0px', backgroundColor: 'rgba(239, 68, 68, 0.12)' }}
          >
            ↵
          </span>
          {'\n'}
        </React.Fragment>
      );
    }
    if (tokenRegex.test(part)) {
      tokenRegex.lastIndex = 0;
      return (
        <span
          key={idx}
          role="button"
          tabIndex={0}
          dir="ltr"
          title={t('tap_to_insert_at_cursor')}
          onMouseDown={(e) => {
            // Prevent blurring the active textarea so the line indicator stays in place
            e.preventDefault();
          }}
          onClick={(e) => {
            e.stopPropagation();
            onInsert(part, targetField);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onInsert(part, targetField);
            }
          }}
          className="inline-block font-sans px-[1px] py-0.5 bg-slate-200 hover:bg-slate-300 active:bg-slate-400 dark:bg-[#2B2E35] dark:hover:bg-[#363B46] dark:active:bg-[#404654] rounded-[2px] text-slate-800 dark:text-slate-100 cursor-pointer select-none transition-colors leading-tight"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
};
