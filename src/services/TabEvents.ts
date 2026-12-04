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
import {
  addCleanupTarget,
  makeCleanupTarget,
} from '../redux/CleanupTargetsSlice';
import { SettingID } from '../typings/Enums';
import AlarmEvents from './AlarmEvents';
import { scheduleTabActionUpdate } from './BrowserActionService';
import CleanupMarker from './CleanupMarker';
import { cadLog, createPartialTabInfo, getSetting, parseTabUrl } from './Libs';
import StoreUser from './StoreUser';

export default class TabEvents extends StoreUser {
  private static readonly TAB_TO_DOMAIN_STORAGE_KEY = 'tabToDomain';

  public static async collectOpenCleanupTargets(): Promise<void> {
    const tabs = await browser.tabs.query({ windowType: 'normal' });
    for (const tab of tabs) {
      TabEvents.collectCleanupTarget(tab);
    }
  }

  private static collectCleanupTarget(tab: Partial<browser.Tabs.Tab>): void {
    StoreUser.store.dispatch(addCleanupTarget(makeCleanupTarget(tab)));
  }

  public static restoreTabToDomain = async (): Promise<void> => {
    const stored = await browser.storage.session.get(
      TabEvents.TAB_TO_DOMAIN_STORAGE_KEY,
    );
    const tabToDomain = stored[TabEvents.TAB_TO_DOMAIN_STORAGE_KEY];

    if (tabToDomain && typeof tabToDomain === 'object') {
      TabEvents.tabToDomain = tabToDomain as Record<number, string>;
      return;
    }

    const tabs = await browser.tabs.query({ windowType: 'normal' });
    TabEvents.tabToDomain = {};
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        TabEvents.tabToDomain[tab.id] = parseTabUrl(tab.url).domain ?? '';
      }
    }
    await TabEvents.saveTabToDomain();
  };

  private static saveTabToDomain = (): Promise<void> =>
    browser.storage.session.set({
      [TabEvents.TAB_TO_DOMAIN_STORAGE_KEY]: TabEvents.tabToDomain,
    });

  public static async onTabUpdated(
    tabId: number,
    changeInfo: browser.Tabs.OnUpdatedChangeInfoType,
    tab: browser.Tabs.Tab,
  ): Promise<void> {
    const debug = getSetting(
      StoreUser.store.getState(),
      SettingID.DEBUG_MODE,
    ) as boolean;
    const partialTabInfo = createPartialTabInfo(tab);

    // Truncate ChangeInfo.favIconUrl as we have no use for it in debug.
    if (changeInfo.favIconUrl && debug) {
      changeInfo.favIconUrl = '***';
    }

    const tasks: Array<Promise<void>> = [];

    if (changeInfo.status === 'complete') {
      tasks.push(
        CleanupMarker.register(tab),
        scheduleTabActionUpdate(tabId, StoreUser.store.getState),
      );
    }

    if (tab.status === 'complete') {
      tasks.push(
        TabEvents.onDomainChanged(tabId, changeInfo, partialTabInfo, debug),
      );
    }

    tasks.push(
      TabEvents.onTabDiscarded(tabId, changeInfo, partialTabInfo, debug),
    );

    await Promise.all(tasks);
  }

  public static async onTabDiscarded(
    tabId: number,
    changeInfo: browser.Tabs.OnUpdatedChangeInfoType,
    tab: Partial<browser.Tabs.Tab>,
    debug: boolean,
  ): Promise<void> {
    if (!getSetting(StoreUser.store.getState(), SettingID.CLEAN_DISCARDED)) {
      return;
    }

    if (changeInfo.discarded || tab.discarded) {
      cadLog(
        {
          msg: 'TabEvents.onTabDiscarded: Tab was discarded.  Executing cleanFromTabEvents',
          x: { tabId, changeInfo, tab },
        },
        debug,
      );
      await TabEvents.cleanFromTabEvents();
    } else {
      cadLog(
        {
          msg: 'TabEvents.onTabDiscarded:  Tab was not discarded.',
          x: { tabId, changeInfo, tab },
        },
        debug,
      );
    }
  }

  public static async onDomainChanged(
    tabId: number,
    changeInfo: browser.Tabs.OnUpdatedChangeInfoType,
    tab: Partial<browser.Tabs.Tab>,
    debug: boolean,
  ): Promise<void> {
    const { domain: mainDomain } = parseTabUrl(tab.url);

    TabEvents.collectCleanupTarget(tab);

    if (TabEvents.tabToDomain[tabId] === undefined && mainDomain !== null) {
      cadLog(
        {
          msg: 'TabEvents.onDomainChange: First mainDomain set.',
          x: { tabId, changeInfo, mainDomain, tab },
        },
        debug,
      );

      TabEvents.tabToDomain[tabId] = mainDomain;
      await TabEvents.saveTabToDomain();
    } else if (
      TabEvents.tabToDomain[tabId] !== mainDomain &&
      (mainDomain !== null ||
        tab.url === 'about:blank' ||
        tab.url === 'about:home' ||
        tab.url === 'about:newtab' ||
        tab.url === 'chrome://newtab/')
    ) {
      const oldMainDomain = TabEvents.tabToDomain[tabId];
      TabEvents.tabToDomain[tabId] = mainDomain ?? '';
      await TabEvents.saveTabToDomain();

      if (
        getSetting(StoreUser.store.getState(), SettingID.CLEAN_DOMAIN_CHANGE)
      ) {
        if (oldMainDomain === '') {
          cadLog(
            {
              msg: 'TabEvents.onDomainChange: mainDomain has changed, but previous domain may have been a blank or new tab.  Not executing domainChangeCleanup',
              x: { tabId, changeInfo, tab },
            },
            debug,
          );
          return;
        }

        cadLog(
          {
            msg: 'TabEvents.onDomainChange: mainDomain has changed.  Executing domainChangeCleanup',
            x: {
              tabId,
              changeInfo,
              oldMainDomain,
              mainDomain,
              tab,
            },
          },
          debug,
        );
        await TabEvents.cleanFromTabEvents();
      }
    } else {
      cadLog(
        {
          msg: 'TabEvents.onDomainChange: mainDomain has not changed yet.',
          x: { tabId, changeInfo, mainDomain, tab },
        },
        debug,
      );
    }
  }

  public static async onTabRemoved(
    tabId: number,
    removeInfo: {
      windowId: number;
      isWindowClosing: boolean;
    },
  ): Promise<void> {
    cadLog(
      {
        msg: 'TabEvents.onDomainChangeRemove: Tab was closed.  Removing old tabToDomain info.',
        x: { tabId, mainDomain: TabEvents.tabToDomain[tabId], removeInfo },
      },
      getSetting(StoreUser.store.getState(), SettingID.DEBUG_MODE) as boolean,
    );

    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete TabEvents.tabToDomain[tabId];

    await Promise.all([
      TabEvents.saveTabToDomain(),
      TabEvents.cleanFromTabEvents(),
    ]);
  }

  public static async onTabReplaced(
    addedTabId: number,
    removedTabId: number,
  ): Promise<void> {
    cadLog(
      {
        msg: 'TabEvents.onTabReplaced: Tab was replaced.  Replace old tabToDomain with the new one',
        x: {
          removedTabId,
          mainDomain: TabEvents.tabToDomain[removedTabId],
          addedTabId,
        },
      },
      getSetting(StoreUser.store.getState(), SettingID.DEBUG_MODE) as boolean,
    );

    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete TabEvents.tabToDomain[removedTabId];

    const tab = await browser.tabs.get(addedTabId);
    const { domain } = parseTabUrl(tab.url);

    TabEvents.collectCleanupTarget(tab);
    TabEvents.tabToDomain[addedTabId] = domain ?? '';
    await TabEvents.saveTabToDomain();
  }

  public static async cleanFromTabEvents() {
    if (!getSetting(StoreUser.store.getState(), SettingID.ACTIVE_MODE)) {
      return;
    }

    await AlarmEvents.scheduleActiveModeCleanup();
  }

  protected static tabToDomain: { [key: number]: string } = {};
}
