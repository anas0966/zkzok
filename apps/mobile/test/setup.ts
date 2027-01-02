/**
 * Test setup: the safe area's own mock (a phone's insets), since no phone measures them here.
 * @module mobile
 */
import { jest } from '@jest/globals';

jest.mock(
  'react-native-safe-area-context',
  () =>
    jest.requireActual<{ default: unknown }>('react-native-safe-area-context/jest/mock').default,
);
