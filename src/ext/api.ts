/**
 * The small part of the browser's extension interface this project uses, typed by hand so that no
 * type package is needed. Firefox calls it `browser`, Chrome `chrome`; in Manifest V3 both return
 * promises.
 */

export interface Sender {
  /** Id of the add-on that sent the message. */
  id?: string;
  tab?: { id?: number; windowId?: number };
  frameId?: number;
  url?: string;
}

/** A lasting line between two parts of the extension. */
export interface Port {
  name: string;
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

interface ExtensionApi {
  runtime: {
    id: string;
    getURL(path: string): string;
    sendMessage(message: unknown): Promise<unknown>;
    openOptionsPage(): Promise<void>;
    connect(info: { name: string }): Port;
    onConnect: { addListener(listener: (port: Port) => void): void };
    onMessage: {
      addListener(
        listener: (message: unknown, sender: Sender, respond: (answer: unknown) => void) => boolean | undefined,
      ): void;
    };
    /** Messages from other add-ons. */
    onMessageExternal?: {
      addListener(
        listener: (message: unknown, sender: Sender, respond: (answer: unknown) => void) => boolean | undefined,
      ): void;
    };
    onInstalled: { addListener(listener: (details: { reason: string }) => void): void };
    getContexts?(filter: { contextTypes: string[] }): Promise<unknown[]>;
  };
  storage: {
    local: {
      get(keys: string | string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
    onChanged: {
      addListener(listener: (changes: Record<string, StorageChange>, area: string) => void): void;
    };
  };
  action?: { onClicked: { addListener(listener: () => void): void } };
  /** Firefox only: the extension's panel at the side of the browser window. */
  sidebarAction?: { toggle(): Promise<void> };
  windows?: { getCurrent(): Promise<{ id?: number }> };
  tabs?: {
    onRemoved: { addListener(listener: (tabId: number) => void): void };
    create?(options: { url: string; active?: boolean }): Promise<{ id?: number }>;
    /** The tab an extension page is shown in; nothing for pages that are not in a tab. */
    getCurrent?(): Promise<{ id?: number; windowId?: number } | undefined>;
    update?(tabId: number, change: { active?: boolean }): Promise<unknown>;
  };
  /** Chrome only: a hidden page that may use the microphone and run workers. */
  offscreen?: {
    createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
  };
}

const scope = globalThis as unknown as { browser?: ExtensionApi; chrome?: ExtensionApi };

export const api: ExtensionApi = (scope.browser ?? scope.chrome)!;

/** True while the extension is alive; false in a page whose extension was reloaded or removed. */
export function alive(): boolean {
  try {
    return Boolean(api?.runtime?.id);
  } catch {
    return false;
  }
}
