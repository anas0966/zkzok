import { describe, expect, it, jest } from '@jest/globals';
import { screen } from '@testing-library/react-native';
import { getLocales } from 'expo-localization';
import { renderRouter } from 'expo-router/testing-library';
import { I18nManager } from 'react-native';
import RootLayout from '../src/app/_layout.tsx';
import WelcomeScreen from '../src/app/index.tsx';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';

jest.mock('expo-localization', () => ({ getLocales: jest.fn() }));

describe('the root layout', () => {
  it.each([
    ['ar-SA', 'ar', true],
    ['en-US', 'en', false],
  ] as const)('starts a phone set to %s in %s, mirrored for Arabic', async (tag, locale, rtl) => {
    jest.mocked(getLocales).mockReturnValue([{ languageTag: tag }] as never);
    jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => undefined);
    await renderRouter({ _layout: RootLayout, index: WelcomeScreen });
    expect(
      screen.getByRole('header', { name: MOBILE_CATALOGS[locale]['mobile.welcome.title'] }),
    ).toBeOnTheScreen();
    expect(I18nManager.forceRTL).toHaveBeenCalledWith(rtl);
  });
});
