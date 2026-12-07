import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ToastQueueProvider, useToast } from '../src/components/toast-queue.tsx';

// A button that shows a toast, like any component deep in an app.
function SaveButton(): React.JSX.Element {
  const { showToast } = useToast();
  return (
    <button
      type="button"
      onClick={() => {
        showToast({ variant: 'success', title: 'Saved', description: 'Product updated' });
      }}
    >
      save
    </button>
  );
}

describe('useToast', () => {
  it('shows toasts from any component and closes them by their translated label', async () => {
    render(
      <ToastQueueProvider closeLabel="إغلاق">
        <SaveButton />
      </ToastQueueProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'save' }));
    await userEvent.click(screen.getByRole('button', { name: 'save' }));
    expect(screen.getAllByText('Saved')).toHaveLength(2);
    const [firstClose] = screen.getAllByRole('button', { name: 'إغلاق' });
    if (firstClose) await userEvent.click(firstClose);
    expect(screen.getAllByText('Saved')).toHaveLength(1);
  });

  it('dismisses a toast by the id showToast returned', () => {
    let dismiss: (() => void) | undefined;
    // Shows one toast and keeps a way to dismiss it.
    function Loader(): React.JSX.Element {
      const { showToast, dismissToast } = useToast();
      return (
        <button
          type="button"
          onClick={() => {
            const id = showToast({ variant: 'loading', title: 'Importing' });
            dismiss = () => {
              dismissToast(id);
            };
          }}
        >
          import
        </button>
      );
    }
    render(
      <ToastQueueProvider closeLabel="Close">
        <Loader />
      </ToastQueueProvider>,
    );
    act(() => {
      screen.getByRole('button', { name: 'import' }).click();
    });
    expect(screen.getByText('Importing')).toBeInTheDocument();
    act(() => {
      dismiss?.();
    });
    expect(screen.queryByText('Importing')).toBeNull();
  });

  it('fails clearly outside its provider', () => {
    expect(() => render(<SaveButton />)).toThrow(/ToastQueueProvider/);
  });
});
