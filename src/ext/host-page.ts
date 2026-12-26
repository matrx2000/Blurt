/** Chrome: the hidden offscreen page. It only connects the host to the extension's messages. */
import { api } from './api.ts';
import { handle, tabGone } from './host.ts';
import type { ToHost } from './messages.ts';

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
