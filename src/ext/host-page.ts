/** Chrome: the hidden offscreen page. It only connects the host to the extension's messages. */
import { api } from './api.ts';
import { handle, onPartial, tabGone } from './host.ts';
import type { ToHost, ToPage } from './messages.ts';

// Diary recordings: the page that records shows the text while it grows.
onPartial((partial) => {
  const message: ToPage = { to: 'page', partial };
  void api.runtime.sendMessage(message).catch(() => {});
});

api.runtime.onMessage.addListener((message, _sender, respond) => {
  const envelope = message as Partial<ToHost> & { tabGone?: number };
  if (envelope.to !== 'host') return undefined;
  if (typeof envelope.tabGone === 'number') {
    tabGone(envelope.tabGone);
    respond({ ok: true });
    return undefined;
  }
  if (!envelope.request || typeof envelope.owner !== 'string' || !envelope.wishes) return undefined;
  void handle(envelope.request, envelope.owner, envelope.wishes).then(respond);
  return true; // the answer comes later
});
