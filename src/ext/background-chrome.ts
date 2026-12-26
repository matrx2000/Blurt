/** Chrome: the service worker. The host lives in an offscreen page, created on first use. */
import { api } from './api.ts';
import type { Answer, Request, ToHost, Wishes } from './messages.ts';
import { route } from './router.ts';

const HOST_PAGE = 'host.html';
/** Chrome allows one offscreen page per profile; this makes sure two requests never create two. */
let creating: Promise<void> | undefined;

async function hostExists(): Promise<boolean> {
  const contexts = await api.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return (contexts?.length ?? 0) > 0;
}

async function ensureHost(): Promise<void> {
  if (await hostExists()) return;
  creating ??= api
    .offscreen!.createDocument({
      url: HOST_PAGE,
      reasons: ['USER_MEDIA'],
      justification: 'Records the microphone while the dictation button or key is held and turns the speech into text on this device.',
    })
    .catch(async (error: unknown) => {
      // Lost a race against another start: fine as long as the page is there now.
      if (!(await hostExists())) throw error;
    })
    .finally(() => {
      creating = undefined;
    });
  await creating;
}

route({
  async ask(request: Request, owner: string, wishes: Wishes, _window: number | undefined): Promise<Answer> {
    // Nothing to cancel or reload if the host was never started.
    if ((request.type === 'cancel' || request.type === 'reload') && !(await hostExists())) return { ok: true };
    await ensureHost();
    const message: ToHost = { to: 'host', request, owner, wishes };
    return (await api.runtime.sendMessage(message)) as Answer;
  },
  tabGone(tabId: number): void {
    void hostExists().then((exists) => {
      if (exists) void api.runtime.sendMessage({ to: 'host', tabGone: tabId }).catch(() => {});
    });
  },
});
