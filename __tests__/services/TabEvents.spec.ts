/**
 * Copyright (c) 2020-2022 Kenneth Tran and CAD Team (https://github.com/Cookie-AutoDelete/Cookie-AutoDelete/graphs/contributors)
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

import { when } from 'jest-when';
import type { Store } from 'redux';
import type * as browser from 'webextension-polyfill';

import { configureWrapStore, State } from '../../src/redux/Store';
import AlarmEvents from '../../src/services/AlarmEvents';
import * as BrowserActionService from '../../src/services/BrowserActionService';
import CookieEvents from '../../src/services/CookieEvents';

import * as Lib from '../../src/services/Libs';
import StoreUser from '../../src/services/StoreUser';
import TabEvents from '../../src/services/TabEvents';

import { addCache } from '../../src/redux/CacheSlice';
import { SettingID } from '../../src/typings/Enums';
import { resetSettings, updateSetting } from '../../src/redux/SettingsSlice';

import { initialState } from '../__mock__/initialState';

const spyAlarmEvents = global.generateSpies(AlarmEvents);

const spyLib = global.generateSpies(Lib);
const spyTabEvents = global.generateSpies(TabEvents);

jest.useFakeTimers();

const store: Store<State> = configureWrapStore(initialState);
StoreUser.init(store);

class TestStore extends StoreUser {
  public static addCache(payload: any) {
    StoreUser.store.dispatch(addCache(payload));
  }

  public static changeSetting(
    name: SettingID,
    value: string | boolean | number,
  ) {
    StoreUser.store.dispatch(updateSetting({ name, value }));
  }

  public static resetSetting() {
    StoreUser.store.dispatch(resetSettings());
  }
}

class TestTabEvents extends TabEvents {
  public static getTabToDomain() {
    return TabEvents.tabToDomain;
  }
  public static setTabToDomain(tabToDomain: Record<number, string>) {
    TabEvents.tabToDomain = tabToDomain;
  }
}

const sampleChangeInfo: browser.Tabs.OnUpdatedChangeInfoType = {
  discarded: false,
  favIconUrl: 'sample',
  status: 'loading|complete',
  title: 'newTitle',
  url: 'sampleURL',
};

const sampleTab = {
  active: true,
  cookieStoreId: 'firefox-default',
  discarded: false,
  hidden: false,
  highlighted: false,
  incognito: false,
  index: 0,
  isArticle: false,
  isInReaderMode: false,
  lastAccessed: 12345678,
  pinned: false,
  url: 'https://www.example.com',
  windowId: 1,
} satisfies browser.Tabs.Tab;

const onDomainChange = (
  tabId: number,
  changeInfo: browser.Tabs.OnUpdatedChangeInfoType,
  tab: browser.Tabs.Tab,
) => {
  const debug = Lib.getSetting(
    store.getState(),
    SettingID.DEBUG_MODE,
  ) as boolean;
  return TabEvents.onDomainChanged(tabId, changeInfo, tab, debug);
};

describe('TabEvents', () => {
  beforeAll(() => {
    jest.mocked(global.browser.action.getTitle).mockResolvedValue('');
    when(global.browser.cookies.getAll).defaultResolvedValue([]);
    when(global.browser.runtime.getManifest)
      .calledWith()
      .mockReturnValue({ version: '0.12.34' } as never);
    // Required so the actual cleaning functions being awaited won't run.
    when(spyAlarmEvents.scheduleActiveModeCleanup)
      .calledWith()
      .mockReturnValue(undefined as never);
  });

  afterEach(() => {
    jest.clearAllTimers();
    TestStore.resetSetting();
  });

  describe('onTabDiscarded', () => {
    it('should do nothing if clean discarded tabs setting is not enabled', () => {
      TestStore.changeSetting(SettingID.CLEAN_DISCARDED, false);
      void TabEvents.onTabDiscarded(0, sampleChangeInfo, sampleTab, false);
      expect(spyLib.createPartialTabInfo).not.toHaveBeenCalled();
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should do nothing if the tab that was updated is not discarded, even if discardedCleanup was true', () => {
      TestStore.changeSetting(SettingID.CLEAN_DISCARDED, true);
      void TabEvents.onTabDiscarded(0, sampleChangeInfo, sampleTab, false);
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should trigger cleaning if clean discarded tabs is enabled and changeInfo was discarded', () => {
      TestStore.changeSetting(SettingID.CLEAN_DISCARDED, true);
      TabEvents.onTabDiscarded(
        0,
        { ...sampleChangeInfo, discarded: true },
        sampleTab,
        false,
      );
      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
    });

    it('should sanitize favIconUrl if debug was enabled', () => {
      TestStore.changeSetting(SettingID.CLEAN_DISCARDED, true);
      TestStore.changeSetting(SettingID.DEBUG_MODE, true);
      TabEvents.onTabUpdated(0, { ...sampleChangeInfo }, sampleTab);
      expect(spyLib.cadLog.mock.calls[0][0].x.changeInfo.favIconUrl).toBe(
        '***',
      );
    });
  });

  describe('onTabUpdate', () => {
    const completeChange = {
      ...sampleChangeInfo,
      status: 'complete' as const,
    };

    it('should ignore updates that are neither complete nor cookie changes', async () => {
      TabEvents.onTabUpdated(0, { title: 'changed' }, sampleTab);
      expect(global.browser.tabs.get).not.toHaveBeenCalled();
      expect(spyLib.getAllCookiesForDomain).not.toHaveBeenCalled();
    });

    it('should preserve the old site marker but update the current navigation', async () => {
      TestStore.changeSetting(SettingID.CLEANUP_CACHE, true);
      const oldTab = {
        ...sampleTab,
        id: 4,
        status: 'complete' as const,
        url: 'https://old.test',
      };
      const currentTab = {
        ...sampleTab,
        id: 4,
        status: 'complete' as const,
        url: 'https://current.test',
      };
      when(global.browser.tabs.get).calledWith(4).mockResolvedValue(currentTab);

      TabEvents.onTabUpdated(4, completeChange, oldTab);
      TabEvents.onTabUpdated(4, completeChange, currentTab);
      await jest.advanceTimersByTimeAsync(750);

      expect(global.browser.cookies.set).toHaveBeenCalledTimes(2);
      expect(
        global.browser.cookies.set.mock.calls.map(([details]) => details.url),
      ).toEqual(
        expect.arrayContaining(['https://old.test', 'https://current.test']),
      );
      expect(global.browser.action.setTitle).toHaveBeenCalledTimes(1);
      expect(spyLib.getAllCookiesForDomain).toHaveBeenCalledWith(
        expect.anything(),
        currentTab,
      );
      expect(global.browser.action.setTitle).toHaveBeenCalledWith(
        expect.objectContaining({ tabId: 4 }),
      );
    });

    it('should sanitize favIconUrl when a complete update is logged', async () => {
      TestStore.changeSetting(SettingID.DEBUG_MODE, true);
      const currentTab = {
        ...sampleTab,
        id: 9,
        status: 'complete' as const,
      };
      const changeInfo = { ...completeChange };
      when(global.browser.tabs.get).calledWith(9).mockResolvedValue(currentTab);

      TabEvents.onTabUpdated(9, changeInfo, currentTab);
      expect(changeInfo.favIconUrl).toBe('***');
      await jest.advanceTimersByTimeAsync(750);
    });
  });

  describe('onDomainChange', () => {
    // Do not change any of the test order as each test relies on the previous actions.

    it('should restore the previous domain after a worker restart', async () => {
      when(global.browser.storage.session.get)
        .calledWith('tabToDomain')
        .mockResolvedValue({ tabToDomain: { 0: 'example.com' } });
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);

      await TabEvents.restoreTabToDomain();
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
        url: 'https://domain.cad',
      });

      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
      expect(TestTabEvents.getTabToDomain()[0]).toBe('domain.cad');
      TestTabEvents.setTabToDomain({});
    });

    it('should do nothing if tab.status is not complete', async () => {
      TabEvents.onTabUpdated(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'loading',
      });
      expect(spyTabEvents.onDomainChanged).not.toHaveBeenCalled();
    });

    it('should set mainDomain on first encounter', async () => {
      expect(Object.keys(TestTabEvents.getTabToDomain()).length).toBe(0);
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should not do anything if mainDomain has not changed yet', async () => {
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should not trigger clean if cleanOnDomainChange was not enabled', async () => {
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
        url: 'http://domain.cad',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('domain.cad');
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should trigger clean if mainDomain was changed and domainChangeCleanup is enabled', async () => {
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);
      // reuse previous tabId to change domain
      expect(TestTabEvents.getTabToDomain()[0]).toBe('domain.cad');
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
    });

    it('should trigger clean if mainDomain was changed to a home/blank/new tab and domainChangeCleanup is enabled', async () => {
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);
      // reuse previous tabId to change domain to blank
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
        url: 'about:blank',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('');
      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
    });

    it('should not trigger cleaning if previous domain was a new/blank/home tab with domainChangeCleanup enabled', async () => {
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);
      // reuse previous tabId of blank tab to new domain.
      expect(TestTabEvents.getTabToDomain()[0]).toBe('');
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });

    it('should not trigger if next domain is an empty string (highly unlikely scenario)', async () => {
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);
      // reuse previous tabId to go from domain to empty string...which usually doesn't happen
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      await onDomainChange(0, sampleChangeInfo, {
        ...sampleTab,
        status: 'complete',
        url: '',
      });
      // Treat as mainDomain unchanged per current logic.
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
    });
  });

  it('requests cleanup when a site navigates to a data URL', async () => {
    const tabToDomain = TestTabEvents.getTabToDomain();
    TestTabEvents.setTabToDomain({ 0: 'example.com' });
    TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);
    try {
      await onDomainChange(
        0,
        { status: 'complete' },
        {
          ...sampleTab,
          status: 'complete',
          url: 'data:text/html,<p>inline page</p>',
        },
      );
      expect(TestTabEvents.getTabToDomain()[0]).toBe('');
      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
    } finally {
      TestTabEvents.setTabToDomain(tabToDomain);
    }
  });

  describe('onDomainChangeRemove', () => {
    // This function doesn't throw any errors when tabId does not exist, so one test covers all.
    it('should remove old mainDomain from closed tabId', async () => {
      expect(TestTabEvents.getTabToDomain()[0]).toBe('example.com');
      await TabEvents.onTabRemoved(0, {
        windowId: 1,
        isWindowClosing: false,
      });
      expect(TestTabEvents.getTabToDomain()[0]).toBe(undefined);
      expect(spyTabEvents.cleanFromTabEvents).toHaveBeenCalledTimes(1);
    });

    it('should replace the old tab mapping', async () => {
      TestTabEvents.setTabToDomain({ 0: 'example.com' });
      when(global.browser.tabs.get)
        .calledWith(1)
        .mockResolvedValue({
          ...sampleTab,
          id: 1,
          url: 'https://domain.cad:8443',
        } as never);

      await TabEvents.onTabReplaced(1, 0);

      expect(TestTabEvents.getTabToDomain()[0]).toBe(undefined);
      expect(TestTabEvents.getTabToDomain()[1]).toBe('domain.cad');
      expect(store.getState().trackedOrigins).toContainEqual({
        origin: 'https://domain.cad:8443',
        cookieStoreId: sampleTab.cookieStoreId,
      });
    });
  });

  describe('cleanup target collection', () => {
    const tab = {
      ...sampleTab,
      id: 12,
      status: 'complete' as const,
      url: 'https://example.test:8443/first',
    };
    const first = {
      origin: 'https://example.test:8443',
      cookieStoreId: tab.cookieStoreId,
    };
    let registryStore: ReturnType<typeof configureWrapStore>;

    beforeEach(() => {
      registryStore = configureWrapStore(initialState);
      StoreUser.init(registryStore);
    });

    afterEach(() => {
      StoreUser.init(store);
    });

    it('backfills open tabs without requesting cleanup and deduplicates existing targets', async () => {
      const blobOrigin = 'https://blob.example.test';
      when(global.browser.tabs.query)
        .calledWith({ windowType: 'normal' })
        .mockResolvedValue([
          tab,
          { ...tab, id: 13, url: first.origin + '/another' },
          {
            ...tab,
            id: 14,
            url: 'https://private.example.test',
            incognito: true,
          },
          { ...tab, id: 15, url: 'ftp://example.test' },
          { ...tab, id: 16, url: 'data:text/plain,hello' },
          { ...tab, id: 17, url: 'blob:' + blobOrigin + '/1234' },
        ]);
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      TestStore.changeSetting(SettingID.CLEAN_DOMAIN_CHANGE, true);

      await TabEvents.collectOpenTrackedOrigins();
      const targets = registryStore.getState().trackedOrigins;
      expect(targets).toEqual([first, { ...first, origin: blobOrigin }]);

      await TabEvents.collectOpenTrackedOrigins();
      expect(registryStore.getState().trackedOrigins).toBe(targets);
      expect(spyTabEvents.cleanFromTabEvents).not.toHaveBeenCalled();
      expect(global.browser.cookies.set).not.toHaveBeenCalled();
    });

    it('keeps each origin through cookie deletion and tab close', async () => {
      const second = { ...first, origin: 'https://example.test:9443' };
      const nextTab = { ...tab, url: second.origin + '/next' };
      const cookie: browser.Cookies.Cookie = {
        domain: 'example.test',
        firstPartyDomain: '',
        hostOnly: true,
        httpOnly: false,
        name: 'session',
        path: '/',
        sameSite: 'lax',
        secure: true,
        session: true,
        storeId: tab.cookieStoreId,
        value: 'value',
      };
      const targets = () => registryStore.getState().trackedOrigins;
      const refresh = jest
        .spyOn(BrowserActionService, 'scheduleTabActionUpdate')
        .mockResolvedValue(undefined);
      try {
        await TabEvents.onTabUpdated(tab.id, { status: 'complete' }, tab);
        expect(targets()).toEqual([first]);

        await TabEvents.onTabUpdated(tab.id, { status: 'complete' }, nextTab);
        expect(targets()).toEqual([first, second]);

        when(global.browser.tabs.query)
          .calledWith({ active: true, windowType: 'normal' })
          .mockResolvedValueOnce([nextTab]);
        await CookieEvents.onCookieChanged({
          removed: true,
          cause: 'explicit',
          cookie,
        });
        expect(targets()).toEqual([first, second]);

        await TabEvents.onTabRemoved(tab.id, {
          windowId: tab.windowId,
          isWindowClosing: false,
        });
        expect(targets()).toEqual([first, second]);
      } finally {
        refresh.mockRestore();
      }
    });
  });

  describe('cleanFromTabEvents', () => {
    afterAll(() => {
      global.browser.alarms.get.mockRestore();
    });

    it('should do nothing if activeMode is disabled', async () => {
      await TabEvents.cleanFromTabEvents();
      expect(spyAlarmEvents.scheduleActiveModeCleanup).not.toHaveBeenCalled();
    });

    it('should create an "alarm" for cleaning when activeMode is enabled', async () => {
      when(global.browser.alarms.get)
        .calledWith('activeModeAlarm')
        .mockResolvedValue(undefined as never);
      TestStore.changeSetting(SettingID.ACTIVE_MODE, true);
      TestStore.changeSetting(SettingID.CLEAN_DELAY, 1);
      await TabEvents.cleanFromTabEvents();
      expect(spyAlarmEvents.scheduleActiveModeCleanup).toHaveBeenCalledTimes(1);
    });
  });
});
