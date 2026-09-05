import { it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vm from 'node:vm';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';

it('sanitizes assistant message HTML and image captions while preserving formatting', () => {
  const dom = new JSDOM('<!doctype html>');
  try {
    const context = vm.createContext({ document: dom.window.document, DOMPurify: createDOMPurify(dom.window), marked: { parse: (text: string) => text } });
    const source = fs.readFileSync(new URL('../../ui/chat.js', import.meta.url), 'utf8');
    vm.runInContext(source, context);
    for (const image of [undefined, 'data:image/png;base64,AA==']) {
      const message = { role: 'assistant', timestamp: 0, image, text: '<b>safe</b><img src=x onerror="alert(1)"><a href="javascript:alert(1)">link</a><style>body{display:none}</style>' };
      context.message = message;
      const element = vm.runInContext('chatCreateMsgEl(message)', context) as HTMLElement;
      assert.equal(element.querySelector('b')?.textContent, 'safe');
      assert.equal(element.querySelector('[onerror]'), null);
      assert.equal(element.querySelector('a')?.hasAttribute('href'), false);
      assert.equal(element.querySelector('style'), null);
    }
    delete context.DOMPurify;
    const fallback = vm.runInContext('chatCreateMsgEl(message)', context) as HTMLElement;
    assert.equal(fallback.querySelector('b'), null);
    assert(fallback.textContent?.includes('<b>safe</b>'));
  } finally { dom.window.close(); }
});
