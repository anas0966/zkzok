import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { compareCatalogs } from '@zkzok/i18n';
import { getLocales } from 'expo-localization';
import { I18nManager, Platform } from 'react-native';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';
import { applyLayoutDirection, resolveDeviceLocale } from '../src/i18n/device-locale.ts';

jest.mock('expo-localization', () => ({ getLocales: jest.fn() }));

const localesOf = (...tags: string[]): void => {
  jest.mocked(getLocales).mockReturnValue(tags.map((languageTag) => ({ languageTag })) as never);
};

describe('the catalogs', () => {
  it('have the same keys and placeholders in both languages', () => {
    expect(compareCatalogs(MOBILE_CATALOGS.en, MOBILE_CATALOGS.ar)).toEqual([]);
    expect(MOBILE_CATALOGS.ar['mobile.auth.signIn.title']).not.toBe(
      MOBILE_CATALOGS.en['mobile.auth.signIn.title'],
    );
  });
});

describe('resolveDeviceLocale', () => {
  it("takes the phone's first supported language, Arabic otherwise", () => {
    localesOf('fr-FR', 'en-GB');
    expect(resolveDeviceLocale()).toBe('en');
    localesOf('ar-JO');
    expect(resolveDeviceLocale()).toBe('ar');
    localesOf('fr-FR');
    expect(resolveDeviceLocale()).toBe('ar');
  });
});

describe('applyLayoutDirection', () => {
  beforeEach(() => {
    jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => undefined);
    jest.spyOn(I18nManager, 'forceRTL').mockImplementation(() => undefined);
  });

  it('mirrors the layout for Arabic and says a restart is needed while it is still LTR', () => {
    expect(applyLayoutDirection('ar')).toBe(!I18nManager.isRTL);
    expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(true);
    expect(applyLayoutDirection('en')).toBe(I18nManager.isRTL);
    expect(I18nManager.forceRTL).toHaveBeenLastCalledWith(false);
  });

  it('leaves the web target to the document', () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    try {
      expect(applyLayoutDirection('ar')).toBe(false);
      expect(I18nManager.forceRTL).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
    }
  });
});
