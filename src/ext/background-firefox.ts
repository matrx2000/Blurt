/**
 * Firefox: the background script. The host lives in the side panel of each browser window, because
 * Firefox refuses the microphone to hidden pages and holds the request back in tabs that are not in
 * front (both measured, Firefox 162), even when the permission is on record.
 *
 * While another add-on's panel with Blurt's button is open instead, that button is the window's
 * host (see embed-protocol.ts). It is reached through a port, not by message.
 */
import { api, type Port } from './api.ts';
import { EMBEDDERS, type WidgetAnswer } from './embed-protocol.ts';
import { AWAKE_KEY, HOST_PORT, failure, type Answer, type PortAnswer, type PortCall, type PortHello, type Request, type ToHost, type Wishes } from './messages.ts';
import { route } from './router.ts';

const NO_PANEL = "Blurt's side panel is closed in this window. Click the Blurt icon in the toolbar to open it, then try again.";
/** If a host on a port has not answered by then, give up rather than leave the page waiting. */
const GIVE_UP_MS = 40000;
/** How long a host on a port gets to connect again after it was called for. */
const CONNECT_MS = 600;
/** Hosts on ports have been called for since this script started. */
let calledFor = false;

/**
 * Hosts connected by port, by browser window. Nothing is lost when the browser stops this script:
 * the ports are cut with it, and the hosts connect again when they are next called for (AWAKE_KEY).
 */
const ports = new Map<number, Port>();
/** Calls on their way through a port, by call number. */
const pending = new Map<number, { port: Port; settle(answer: Answer): void }>();
let calls = 0;

api.runtime.onConnect.addListener((port) => {
  if (port.name !== HOST_PORT) return;
  let window: number | undefined;
  port.onMessage.addListener((message) => {
    const said = message as Partial<PortHello & PortAnswer>;
    if (typeof said.window === 'number') {
      window = said.window;
      ports.set(window, port);
    } else if (typeof said.id === 'number' && said.answer) {
      pending.get(said.id)?.settle(said.answer);
    }
  });
  port.onDisconnect.addListener(() => {
    if (window !== undefined && ports.get(window) === port) ports.delete(window);
    for (const call of pending.values()) {
      if (call.port === port) call.settle(failure('failed', 'The panel that was listening has been closed.'));
    }
  });
});

route({
  async ask(request: Request, owner: string, wishes: Wishes, window: number | undefined): Promise<Answer> {
    const message: ToHost = { to: 'host', request, owner, wishes, ...(window === undefined ? {} : { window }) };
    let answer: Answer | undefined;
    try {
      // Every open panel hears this; only the one in the asking page's window answers.
      answer = (await api.runtime.sendMessage(message)) as Answer | undefined;
    } catch {
      // Nobody is listening: no panel of Blurt's own is open anywhere.
    }
    if (answer) return answer;
    const port = window === undefined ? undefined : await portFor(window);
    if (port) return call(port, request, owner, wishes);
    // Nothing to cancel or reload where no panel is open.
    if (request.type === 'cancel' || request.type === 'reload') return { ok: true };
    return failure('no-panel', NO_PANEL);
  },
  tabGone(tabId: number): void {
    void api.runtime.sendMessage({ to: 'host', tabGone: tabId }).catch(() => {});
    const gone: PortCall = { tabGone: tabId };
    for (const port of ports.values()) post(port, gone);
  },
  iconClicked(): void {
    // Must be called straight from the click, or Firefox refuses it.
    void api.sidebarAction?.toggle();
  },
});

/** The host connected by port for this browser window, if there is one. */
async function portFor(window: number): Promise<Port | undefined> {
  if (!ports.has(window) && !calledFor) {
    // This script was stopped and started since, which cut the ports. Hosts that are still there see
    // this change and connect again; once per start is enough, later ones connect by themselves.
    // Not written when this script starts: in Firefox 162 a write at that moment, right after the
    // add-on was installed, left the settings page waiting for ever on its first read of the storage.
    calledFor = true;
    const since = Date.now();
    await api.storage.local.set({ [AWAKE_KEY]: since });
    while (!ports.has(window) && Date.now() - since < CONNECT_MS) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  return ports.get(window);
}

function call(port: Port, request: Request, owner: string, wishes: Wishes): Promise<Answer> {
  return new Promise<Answer>((resolve) => {
    const id = ++calls;
    const timer = setTimeout(() => settle(failure('failed', `The panel that listens did not answer within ${GIVE_UP_MS / 1000} s.`)), GIVE_UP_MS);
    function settle(answer: Answer): void {
      clearTimeout(timer);
      pending.delete(id);
      resolve(answer);
    }
    pending.set(id, { port, settle });
    const sent: PortCall = { id, request, owner, wishes };
    if (!post(port, sent)) settle(failure('failed', 'The panel that was listening has been closed.'));
  });
}

function post(port: Port, message: PortCall): boolean {
  try {
    port.postMessage(message);
    return true;
  } catch {
    return false;
  }
}

// An add-on that may show Blurt's microphone button in its own page asks where the button's page is
// (see embed-protocol.ts). Nobody else gets an answer.
api.runtime.onMessageExternal?.addListener((message, sender, respond) => {
  if (!EMBEDDERS.includes(sender.id ?? '')) return undefined;
  if ((message as { blurt?: unknown } | null)?.blurt !== 'widget') return undefined;
  const answer: WidgetAnswer = { widget: api.runtime.getURL('embed.html'), version: 1 };
  respond(answer);
  return undefined;
});
