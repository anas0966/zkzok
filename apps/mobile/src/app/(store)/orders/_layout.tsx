/**
 * The orders tab's stack (P6-04): the list, then an order over it.
 * @module mobile
 */
import { Stack } from 'expo-router';

/**
 * Stacks the orders' screens, with the screens' own headers.
 *
 * @returns The stack.
 */
export default function OrdersStackLayout(): React.JSX.Element {
  return <Stack screenOptions={{ headerShown: false }} />;
}
