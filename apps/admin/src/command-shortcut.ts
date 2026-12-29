/**
 * The command palette's shortcut (Figma 82, P5-11), apart from the palette itself so the
 * shell listens for it without loading the palette before it is first opened.
 * @module admin
 */
import { useEffect } from 'react';

/**
 * Opens and closes the palette with ⌘K (Ctrl+K elsewhere), from anywhere in the admin.
 *
 * @param toggle - Opens it when closed, closes it when open.
 */
export function useCommandShortcut(toggle: () => void): void {
  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        toggle();
      }
    };
    document.addEventListener('keydown', handleKeydown);
    return () => {
      document.removeEventListener('keydown', handleKeydown);
    };
  }, [toggle]);
}
