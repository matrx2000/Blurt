/**
 * Firefox: the background script. The host lives in the side panel of each browser window, because
 * Firefox refuses the microphone to hidden pages and holds the request back in tabs that are not in
 * front (both measured, Firefox 162), even when the permission is on record.
 */
import { api } from './api.ts';
import { failure, type Answer, type Request, type ToHost, type Wishes } from './messages.ts';
import { route } from './router.ts';

const NO_PANEL = "Blurt's side panel is closed in this window. Click the Blurt icon in the toolbar to open it, then try again.";

route({
  async ask(request: Request, owner: string, wishes: Wishes, window: number | undefined): Promise<Answer> {
    const message: ToHost = { to: 'host', request, owner, wishes, ...(window === undefined ? {} : { window }) };
    let answer: Answer | undefined;
    try {
      // Every open panel hears this; only the one in the asking page's window answers.
      answer = (await api.runtime.sendMessage(message)) as Answer | undefined;
    } catch {
      // Nobody is listening: no panel is open anywhere.
    }
    if (answer) return answer;
    // Nothing to cancel or reload where no panel is open.
    if (request.type === 'cancel' || request.type === 'reload') return { ok: true };
    return failure('no-panel', NO_PANEL);
  },
  tabGone(tabId: number): void {
    void api.runtime.sendMessage({ to: 'host', tabGone: tabId }).catch(() => {});
  },
  iconClicked(): void {
    // Must be called straight from the click, or Firefox refuses it.
    void api.sidebarAction?.toggle();
  },
});
