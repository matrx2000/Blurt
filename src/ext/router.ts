/**
 * The background script's job: pass requests from pages to the host and open the settings page. It
 * keeps nothing in memory that matters, because the browser may stop and restart it at any time.
 */
import { api, type Sender } from './api.ts';
import { failure, type Answer, type Request, type Wishes } from './messages.ts';
import { loadSettings } from './settings.ts';

/** How a request reaches the host; differs between Chrome (offscreen page) and Firefox (same page). */
export interface HostLink {
  /** `window` is the browser window of the page that asked, where known. */
  ask(request: Request, owner: string, wishes: Wishes, window: number | undefined): Promise<Answer>;
  tabGone(tabId: number): void;
  /** What a click on the toolbar icon does, if not "open the settings". */
  iconClicked?(): void;
}

export function route(host: HostLink): void {
  api.runtime.onMessage.addListener((message, sender, respond) => {
    const envelope = message as { to?: string; request?: Request };
    if (envelope.to !== 'background' || !envelope.request) return undefined;
    const request = envelope.request;
    if (request.type === 'open-settings') {
      void api.runtime.openOptionsPage();
      respond({ ok: true });
      return undefined;
    }
    loadSettings()
      .then((settings) => host.ask(request, ownerOf(sender), { model: settings.model, microphone: settings.microphone, words: settings.words }, sender.tab?.windowId))
      .catch((error: unknown): Answer => failure('failed', error instanceof Error ? error.message : String(error)))
      .then(respond);
    return true; // the answer comes later
  });

  api.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') void api.runtime.openOptionsPage();
  });
  api.action?.onClicked.addListener(() => (host.iconClicked ? host.iconClicked() : void api.runtime.openOptionsPage()));
  api.tabs?.onRemoved.addListener((tabId) => host.tabGone(tabId));
}

/** "tab:frame" for a page, or "page:<address>" for one of the extension's own pages. */
function ownerOf(sender: Sender): string {
  if (sender.tab?.id !== undefined) return `${sender.tab.id}:${sender.frameId ?? 0}`;
  return `page:${sender.url ?? ''}`;
}
