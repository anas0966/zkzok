/**
 * Small helpers that every store screen uses (P5-01: out of the products page, whose code
 * every screen downloaded with them).
 * @module admin
 */
import { useEffect, useState } from 'react';

/**
 * Reads the store id from the route's parameters.
 *
 * @param params - The route's parameters.
 * @returns The store id (empty when missing, which the API reads as "not found").
 */
export function readStoreIdParam(params: unknown): string {
  const value = (params as Record<string, unknown> | null)?.['storeId'];
  return typeof value === 'string' ? value : '';
}

/**
 * Keeps a typed value until typing pauses, so each keystroke does not query the server.
 *
 * @param value - The value as typed.
 * @param delay - The pause, in milliseconds.
 * @returns The value after the pause.
 */
export function useDebouncedValue(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);
  return settled;
}
