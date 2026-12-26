/**
 * Blurt's microphone button inside another add-on's page (Firefox).
 *
 * Another add-on cannot get Blurt's button the usual way: a browser never runs one add-on's scripts
 * inside another add-on's pages. So that add-on shows a small Blurt page in a frame instead
 * (embed.html). The frame holds the button, the microphone and the speech model, and hands the
 * finished text to the page around it. Only add-ons named in EMBEDDERS may load the frame.
 *
 * How the other add-on uses it:
 *   1. It asks Blurt where the frame is:
 *        browser.runtime.sendMessage('blurt@local-dictation', { blurt: 'widget' })  →  WidgetAnswer
 *   2. It shows <iframe src="<widget>?window=<its window id>" allow="microphone">, 26 by 26 pixels,
 *      and keeps it loaded for as long as its page is open.
 *   3. The two talk with window.postMessage, using the messages below.
 *
 * The other add-on must have the microphone permission itself: Firefox decides by the page around
 * the frame, not by the frame (measured, Firefox 162). When it is missing the frame says so
 * ('mic-permission') and the other add-on asks the user. It should ask on a page of its own in a
 * tab: asked from a side panel, Firefox's question did not reach the user. It may send 'allowed'
 * afterwards; the frame looks at the permission again at every press anyway.
 */
import type { Hotkey } from './hotkey.ts';
import type { Problem } from './messages.ts';
import type { PressStyle } from './settings.ts';

/** Add-ons that may show the button, by their Firefox add-on id. */
export const EMBEDDERS = ['sitejanitor@sitejanitor.local'];

/** What the add-on asks Blurt's background script. */
export interface WidgetQuestion {
  blurt: 'widget';
}

export interface WidgetAnswer {
  /** Address of the frame's page. */
  widget: string;
  /** Version of this protocol. */
  version: 1;
}

export type WidgetPhase = 'idle' | 'starting' | 'recording' | 'finishing';

/** Frame to the page around it. */
export type FromWidget =
  /**
   * Sent when the frame has loaded and again when Blurt's settings change. `key` is the dictation
   * key; `buttons` is false when the user has switched Blurt's buttons off (the key still works).
   */
  | { blurt: 'ready'; key: Hotkey | null; press: PressStyle; buttons: boolean }
  | { blurt: 'phase'; phase: WidgetPhase }
  /** A finished dictation. Plain text. */
  | { blurt: 'text'; text: string }
  /**
   * Something is in the way. 'mic-permission': the add-on around the frame has not been allowed the
   * microphone; it should ask the user now. 'mic-not-kept': the user allowed it, but Firefox did not
   * keep the permission ("Remember this decision" was not ticked). 'empty': nothing was heard.
   */
  | { blurt: 'problem'; problem: Problem | 'mic-permission' | 'mic-not-kept' | 'empty'; message: string };

/** The page around the frame to the frame. */
export type ToWidget =
  /** The dictation key went down or up while the cursor was in the page's own text box. */
  | { blurt: 'down' }
  | { blurt: 'up' }
  /** Stop now and use what was said (the key's release may have been missed). */
  | { blurt: 'end' }
  /** Throw the recording away (Esc). */
  | { blurt: 'cancel' }
  /** The user has just allowed the page the microphone. */
  | { blurt: 'allowed' }
  /** Open Blurt's settings page. */
  | { blurt: 'settings' };
