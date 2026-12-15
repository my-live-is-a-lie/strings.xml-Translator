// @vitest-environment jsdom
// The note beside the key field: it appears only when the build really has no translation server.
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => vi.fn());

vi.mock('../../utils/translation/serverCapability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/translation/serverCapability')>();
  return { ...actual, probeTranslationServer: probe };
});

import { ServerNeededNote } from './ServerNeededNote';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  probe.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = async (engine: string) => {
  await act(async () => {
    root.render(<ServerNeededNote engine={engine} />);
  });
  // Let the probe's promise settle.
  await act(async () => {
    await Promise.resolve();
  });
};

describe('the note beside a provider key', () => {
  it('warns when the build has no translation server', async () => {
    probe.mockResolvedValue('no-server');
    await render('deepl');
    const note = container.querySelector('[data-testid="server-needed-warning"]');
    expect(note).not.toBeNull();
    expect(note?.textContent).toContain('خادم الترجمة');
    expect(note?.textContent).toContain('Gemini');
  });

  it('says nothing when the server answers', async () => {
    probe.mockResolvedValue('server');
    await render('deepl');
    expect(container.querySelector('[data-testid="server-needed-warning"]')).toBeNull();
    expect(container.querySelector('[data-testid="server-needed-unknown"]')).toBeNull();
  });

  it('asks for a retry instead of claiming the build has no server when the answer is unknown', async () => {
    probe.mockResolvedValue('unknown');
    await render('lara');
    const note = container.querySelector('[data-testid="server-needed-unknown"]');
    expect(note).not.toBeNull();
    expect(note?.textContent).toContain('تعذّر التأكد');
    expect(container.querySelector('[data-testid="server-needed-warning"]')).toBeNull();
  });

  it('drops the previous engine’s warning when the engine changes', async () => {
    probe.mockResolvedValue('no-server');
    await render('deepl');
    expect(container.querySelector('[data-testid="server-needed-warning"]')).not.toBeNull();
    probe.mockReturnValue(new Promise(() => {}));
    await render('gemini');
    expect(container.querySelector('[data-testid="server-needed-warning"]')).toBeNull();
  });

  it('shows nothing for a provider that runs in the browser, and never probes for it', async () => {
    await render('gemini');
    expect(probe).not.toHaveBeenCalled();
    expect(container.textContent).toBe('');
  });
});
