/**
 * Firefox: makes this page the host (microphone and speech model) for one browser window. Used by
 * the side panel, and by the button shown inside another add-on's panel, which takes the side
 * panel's place while it is open (Firefox shows one side panel per window).
 */
import { api, type Port } from './api.ts';
import { handle, onPartial, tabGone } from './host.ts';
import { AWAKE_KEY, HOST_PORT, type Answer, type PortAnswer, type PortCall, type PortHello, type Request, type ToHost, type ToPage, type Wishes } from './messages.ts';

export interface WindowHost {
  /** The browser window this page sits in. Until it is known the page answers nothing. */
  window(): number | undefined;
  /** A reason not to do this request at all, or nothing to go ahead. */
  refuse?(request: Request): Promise<Answer | undefined>;
  before?(request: Request): void;
  after?(request: Request, answer: Answer): void;
}

/** The side panel: it hears the background's messages. */
export function serveWindow(host: WindowHost): void {
  api.runtime.onMessage.addListener((message, _sender, respond) => {
    const envelope = message as Partial<ToHost> & { tabGone?: number };
    if (envelope.to !== 'host') return undefined;
    if (typeof envelope.tabGone === 'number') {
      tabGone(envelope.tabGone);
      return undefined;
    }
    if (!envelope.request || typeof envelope.owner !== 'string' || !envelope.wishes) return undefined;
    // A page in another window is served by that window's own host.
    const mine = host.window();
    if (mine === undefined || envelope.window !== mine) return undefined;
    void answerFor(host, envelope.request, envelope.owner, envelope.wishes).then(respond);
    return true; // the answer comes later
  });
  relayPartials();
}

/**
 * The button inside another add-on's panel: the background's messages do not reach it, so it keeps
 * a port to the background open and is called through that. See HOST_PORT.
 */
export function serveWindowByPort(host: WindowHost): void {
  let port: Port | undefined;
  const connect = (): void => {
    const mine = host.window();
    if (mine === undefined) return;
    try {
      port?.disconnect();
    } catch {
      // It was cut already.
    }
    const line = api.runtime.connect({ name: HOST_PORT });
    port = line;
    line.onDisconnect.addListener(() => {
      // The background went idle. It calls when it needs this host (below); connecting now would only wake it.
      if (port === line) port = undefined;
    });
    line.onMessage.addListener((message) => {
      const call = message as PortCall;
      if ('tabGone' in call) {
        tabGone(call.tabGone);
        return;
      }
      void answerFor(host, call.request, call.owner, call.wishes).then((answer) => {
        const reply: PortAnswer = { id: call.id, answer };
        try {
          line.postMessage(reply);
        } catch {
          // The background is gone; nobody is waiting for this any more.
        }
      });
    });
    const hello: PortHello = { window: mine };
    line.postMessage(hello);
  };
  connect();
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[AWAKE_KEY]) connect();
  });
  relayPartials();
}

async function answerFor(host: WindowHost, request: Request, owner: string, wishes: Wishes): Promise<Answer> {
  host.before?.(request);
  const answer = (await host.refuse?.(request)) ?? (await handle(request, owner, wishes));
  host.after?.(request, answer);
  return answer;
}

/** Diary recordings: the diary page shows the text while it grows. */
function relayPartials(): void {
  onPartial((partial) => {
    const message: ToPage = { to: 'page', partial };
    void api.runtime.sendMessage(message).catch(() => {});
  });
}
