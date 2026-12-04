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

import type * as browser from 'webextension-polyfill';

import { configureWrapStore } from '../../src/redux/Store';
import * as BrowserActionService from '../../src/services/BrowserActionService';
import CleanupMarker from '../../src/services/CleanupMarker';
import CookieEvents from '../../src/services/CookieEvents';
import * as Lib from '../../src/services/Libs';
import StoreUser from '../../src/services/StoreUser';
import { initialState } from '../__mock__/initialState';

const spyLib = global.generateSpies(Lib);

const defaultCookie: browser.Cookies.Cookie = {
  domain: 'domain.com',
  hostOnly: false,
  httpOnly: false,
  name: 'CookieName',
  path: '/',
  sameSite: 'no_restriction',
  secure: false,
  session: true,
  storeId: 'firefox-default',
  value: 'CookieValue',
  firstPartyDomain: '',
};

const defaultTab: browser.Tabs.Tab = {
  active: true,
  cookieStoreId: 'firefox-container-00',
  hidden: false,
  highlighted: false,
  incognito: false,
  id: 1,
  index: 0,
  isArticle: false,
  isInReaderMode: false,
  lastAccessed: 12345678,
  pinned: false,
  url: 'https://domain.com',
  windowId: 1,
};

describe('CookieEvents', () => {
  when(global.browser.tabs.query)
    .calledWith({ active: true, windowType: 'normal' })
    .mockResolvedValue([
      defaultTab,
      { ...defaultTab, url: 'https://example.com' },
    ] as never);

  describe('onCookieChanged()', () => {
    const spyTabUpdate = jest
      .spyOn(BrowserActionService, 'scheduleTabActionUpdate')
      .mockResolvedValue(undefined);
    const spyCleanupMarker = jest
      .spyOn(CleanupMarker, 'register')
      .mockResolvedValue(undefined);

    beforeAll(() => {
      StoreUser.init(configureWrapStore(initialState));
    });

    afterAll(() => {
      spyTabUpdate.mockRestore();
      spyCleanupMarker.mockRestore();
    });

    it('should do nothing if cookie is not part of any active tabs', async () => {
      await CookieEvents.onCookieChanged({
        removed: false,
        cookie: { ...defaultCookie, domain: '1.1.1.1' },
        cause: 'overwrite',
      });
      expect(spyTabUpdate).not.toHaveBeenCalled();
    });

    it('should force update that active tab if the domain matches', async () => {
      const cookie = { ...defaultCookie };
      await CookieEvents.onCookieChanged({
        removed: false,
        cookie,
        cause: 'overwrite',
      });
      expect(spyTabUpdate).toHaveBeenCalledTimes(1);
      expect(spyCleanupMarker).toHaveBeenCalledWith(defaultTab);
      expect(cookie.value).toBe('***');
    });

    it('waits for every matching tab update', async () => {
      global.browser.tabs.query.mockResolvedValueOnce([
        { ...defaultTab, id: 1 },
        { ...defaultTab, id: 2 },
      ]);
      const firstUpdate = Promise.withResolvers<void>();
      const secondUpdate = Promise.withResolvers<void>();
      spyTabUpdate
        .mockReturnValueOnce(firstUpdate.promise)
        .mockReturnValueOnce(secondUpdate.promise);

      let finished = false;
      const update = CookieEvents.onCookieChanged({
        removed: false,
        cookie: { ...defaultCookie },
        cause: 'overwrite',
      }).then(() => {
        finished = true;
      });

      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(spyTabUpdate.mock.calls.map(([id]) => id)).toEqual([1, 2]);
      firstUpdate.resolve();
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(finished).toBe(false);

      secondUpdate.resolve();
      await update;
      expect(finished).toBe(true);
    });

    it('should not force tab update if tab url is undefined', async () => {
      when(global.browser.tabs.query)
        .calledWith({ active: true, windowType: 'normal' })
        .mockResolvedValue([{ ...defaultTab, url: undefined }] as never);
      await CookieEvents.onCookieChanged({
        removed: false,
        cookie: defaultCookie,
        cause: 'overwrite',
      });
      expect(spyLib.getHostname).not.toHaveBeenCalled();
    });

    it('should not force tab update if tab id is undefined', async () => {
      when(global.browser.tabs.query)
        .calledWith({ active: true, windowType: 'normal' })
        .mockResolvedValue([{ ...defaultTab, id: undefined }] as never);
      await CookieEvents.onCookieChanged({
        removed: false,
        cookie: defaultCookie,
        cause: 'overwrite',
      });
      expect(spyLib.getHostname).not.toHaveBeenCalled();
    });
  });
});
