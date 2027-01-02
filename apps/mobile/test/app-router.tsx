/**
 * Renders the whole app through expo-router at a given address, in a language, with the
 * identity client replaced by the test's answers.
 * @module mobile
 */
import { jest } from '@jest/globals';
import type { SupportedLocale } from '@zkzok/i18n/locales';
import { getLocales } from 'expo-localization';
import { renderRouter } from 'expo-router/testing-library';
import StoreTabsLayout from '../src/app/(store)/_layout.tsx';
import HomeScreen from '../src/app/(store)/home.tsx';
import MoreScreen from '../src/app/(store)/more.tsx';
import OrderScreen from '../src/app/(store)/orders/[orderId].tsx';
import OrdersStackLayout from '../src/app/(store)/orders/_layout.tsx';
import OrdersScreen from '../src/app/(store)/orders/index.tsx';
import RootLayout from '../src/app/_layout.tsx';
import StartScreen from '../src/app/index.tsx';
import SignInScreen from '../src/app/sign-in.tsx';
import StoresScreen from '../src/app/stores.tsx';
import TwoFactorScreen from '../src/app/two-factor.tsx';

/** The app's routes, as the router finds them in `src/app`. */
const ROUTES = {
  _layout: RootLayout,
  index: StartScreen,
  'sign-in': SignInScreen,
  'two-factor': TwoFactorScreen,
  stores: StoresScreen,
  '(store)/_layout': StoreTabsLayout,
  '(store)/home': HomeScreen,
  '(store)/more': MoreScreen,
  '(store)/orders/_layout': OrdersStackLayout,
  '(store)/orders/index': OrdersScreen,
  '(store)/orders/[orderId]': OrderScreen,
};

/**
 * Opens the app at an address.
 *
 * @param initialUrl - Where it opens, e.g. `/sign-in`.
 * @param locale - The phone's language.
 * @returns The rendered router.
 */
export async function openApp(
  initialUrl: string,
  locale: SupportedLocale = 'en',
): Promise<ReturnType<typeof renderRouter>> {
  jest.mocked(getLocales).mockReturnValue([{ languageTag: locale }] as never);
  return await renderRouter(ROUTES, { initialUrl });
}
