/** Firefox: there is no offscreen page, so the background page is also the host. */
import { handle, tabGone } from './host.ts';
import { route } from './router.ts';

route({ ask: handle, tabGone });