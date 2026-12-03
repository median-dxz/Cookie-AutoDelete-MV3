/**
 * Copyright (c) 2017-2022 Kenny Do and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
 * Licensed under MIT (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/blob/3.X.X-Branch/LICENSE)
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import browser from 'webextension-polyfill';
import { SettingID } from '../typings/Enums';
import { scheduleTabActionUpdate } from './BrowserActionService';
import CleanupMarker from './CleanupMarker';
import {
  cadLog,
  createPartialTabInfo,
  extractMainDomain,
  getHostname,
  getSetting,
} from './Libs';
import StoreUser from './StoreUser';

export type CookieChangeInfo = {
  removed: boolean;
  cookie: browser.Cookies.Cookie;
  cause: browser.Cookies.OnChangedCause;
};

export default class CookieEvents extends StoreUser {
  public static async onCookieChanged(changeInfo: CookieChangeInfo) {
    const debug = getSetting(
      StoreUser.store.getState(),
      SettingID.DEBUG_MODE,
    ) as boolean;

    // Truncate cookie value (purely for debug)
    changeInfo.cookie.value = '***';
    // Get the current active tab(s)
    const tabQuery = await browser.tabs.query({
      active: true,
      windowType: 'normal',
    });
    await Promise.all(
      tabQuery.map(async (tab) => {
        // Tabs.id with tabs.TAB_ID_NONE do not host content tabs
        // Tabs.url is always present as we already have the 'tabs' permission.
        if (!tab.id || !tab.url) return;
        const tabId = tab.id;

        if (
          extractMainDomain(getHostname(tab.url)) ===
          extractMainDomain(changeInfo.cookie.domain)
        ) {
          const partialTabInfo = createPartialTabInfo(tab);

          cadLog(
            {
              msg: 'TabEvents.onTabUpdate: cleanup marker check started and tab action update queued.',
              x: { tabId, changeInfo, partialTabInfo },
            },
            debug,
          );

          // Force Tab Update function
          await Promise.all([
            CleanupMarker.register(tab),
            scheduleTabActionUpdate(tabId, StoreUser.store.getState),
          ]);
        }
      }),
    );
  }
}
