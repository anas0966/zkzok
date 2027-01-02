import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import * as ReactNative from 'react-native';
import { Text } from 'react-native';
import { AppProviders } from '../src/components/app-providers.tsx';
import { buildTextStyle, convertTokenTextStyle, useTheme } from '../src/theme/theme.tsx';
import { NATIVE_TOKENS } from '../src/theme/tokens.ts';
import { renderInApp } from './render.tsx';

function SchemeProbe(): React.JSX.Element {
  const theme = useTheme();
  return <Text>{`${theme.scheme} ${theme.colors.background} ${String(theme.space['4'])}`}</Text>;
}

describe('buildTextStyle', () => {
  it('takes each language its own size, and Arabic no letter spacing', () => {
    const en = buildTextStyle('heading-h1', 'en');
    const ar = buildTextStyle('heading-h1', 'ar');
    expect(en.fontSize).toBe(NATIVE_TOKENS.fonts.en.fontSizes['4xl']);
    expect(ar.fontSize).toBe(NATIVE_TOKENS.fonts.ar.fontSizes['4xl']);
    expect(en.fontWeight).toBe('700');
    expect(ar.letterSpacing).toBe(0);
    expect(en.lineHeight).toBe(
      Math.round(Number(en.fontSize) * NATIVE_TOKENS.textStyles['heading-h1'].lineHeight),
    );
  });

  it('leaves the line height to the font when the style has none', () => {
    const style = { size: 'sm', fontWeight: '400', lineHeight: null, letterSpacing: 0.01 } as const;
    expect(convertTokenTextStyle(style, 'en')).not.toHaveProperty('lineHeight');
    expect(convertTokenTextStyle(style, 'en').letterSpacing).toBeGreaterThan(0);
    expect(buildTextStyle('body-default', 'en').lineHeight).toBeGreaterThan(0);
  });
});

describe('ThemeProvider', () => {
  it('gives the fixed scheme its colours and the spacing scale', async () => {
    await renderInApp(<SchemeProbe />, 'en', 'dark');
    expect(screen.getByText(`dark ${NATIVE_TOKENS.colors.dark.background} 16`)).toBeOnTheScreen();
  });

  it.each(['dark', 'light', null] as const)(
    "follows the phone's %s setting when no scheme is fixed",
    async (phone) => {
      jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue(phone);
      await render(
        <AppProviders locale="en">
          <SchemeProbe />
        </AppProviders>,
      );
      const scheme = phone === 'dark' ? 'dark' : 'light';
      expect(screen.getByText(new RegExp(`^${scheme} `, 'u'))).toBeOnTheScreen();
    },
  );

  it('refuses to be read outside a provider', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(render(<SchemeProbe />)).rejects.toThrow(/ThemeProvider/);
  });
});
