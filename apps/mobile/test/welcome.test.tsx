import { describe, expect, it } from '@jest/globals';
import { screen } from '@testing-library/react-native';
import WelcomeScreen from '../src/app/index.tsx';
import { MOBILE_CATALOGS } from '../src/i18n/catalog.ts';
import { NATIVE_TOKENS } from '../src/theme/tokens.ts';
import { MATRIX, renderInApp } from './render.tsx';

describe('the welcome screen', () => {
  it.each(MATRIX)('speaks %s in the %s scheme, its title a heading', async (locale, scheme) => {
    await renderInApp(<WelcomeScreen />, locale, scheme);
    const messages = MOBILE_CATALOGS[locale];
    const title = screen.getByRole('header', { name: messages['mobile.welcome.title'] });
    expect(title).toHaveStyle({ color: NATIVE_TOKENS.colors[scheme].foreground });
    expect(screen.getByText(messages['mobile.welcome.body'])).toHaveStyle({
      color: NATIVE_TOKENS.colors[scheme]['muted-foreground'],
    });
    expect(screen.getByText(messages['mobile.welcome.soon'])).toBeOnTheScreen();
  });
});
