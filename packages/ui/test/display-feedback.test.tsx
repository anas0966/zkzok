import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Alert } from '../src/components/alert.tsx';
import { Avatar, readInitials } from '../src/components/avatar.tsx';
import { Badge } from '../src/components/badge.tsx';
import { Progress } from '../src/components/progress.tsx';
import { Skeleton } from '../src/components/skeleton.tsx';
import { Toast, ToastProvider } from '../src/components/toast.tsx';
import { Tooltip, TooltipProvider } from '../src/components/tooltip.tsx';
import { STATUS_TONE_CLASSES } from '../src/lib/tones.ts';

describe('Badge', () => {
  it('uses the shared status tone for each semantic variant', () => {
    for (const tone of Object.keys(STATUS_TONE_CLASSES) as (keyof typeof STATUS_TONE_CLASSES)[]) {
      const { unmount } = render(<Badge variant={tone}>{tone}</Badge>);
      expect(screen.getByText(tone)).toHaveClass(`bg-${tone}-subtle`, `text-${tone}`);
      unmount();
    }
  });

  it('defaults to primary with the Figma size and a decorative icon', () => {
    render(<Badge icon="check">Paid</Badge>);
    const badge = screen.getByText('Paid');
    expect(badge).toHaveClass('bg-primary', 'rounded-sm', 'px-2', 'py-0.5', 'text-label-small');
    expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(badge.querySelector('svg')).toHaveAttribute('width', '12');
  });
});

describe('readInitials', () => {
  it('takes whole characters from the first two words', () => {
    expect(readInitials('Urban Threads')).toBe('UT');
    expect(readInitials('ركن الأطفال')).toBe('را');
    expect(readInitials('  Kids ')).toBe('K');
    // A letter with a combining accent stays one initial.
    expect(readInitials('E\u0301mile Zola')).toBe('E\u0301Z');
  });
});

describe('Avatar', () => {
  it('shows the initials when there is no image, at the requested size', () => {
    render(<Avatar initials="AS" size="lg" />);
    const initials = screen.getByText('AS');
    expect(initials.parentElement).toHaveClass('size-10', 'rounded-full', 'bg-muted');
    expect(initials).toHaveClass('text-label-default');
  });

  it('uses the small text style for sm and md', () => {
    render(<Avatar initials="AO" />);
    expect(screen.getByText('AO')).toHaveClass('text-label-small');
    expect(screen.getByText('AO').parentElement).toHaveClass('size-8');
  });
});

describe('Alert', () => {
  it('announces destructive alerts assertively and others politely', () => {
    const { rerender } = render(<Alert variant="destructive" title="Payment failed" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Payment failed');
    rerender(<Alert variant="success" title="Saved" />);
    expect(screen.getByRole('status')).toHaveClass('bg-success-subtle');
  });

  it('shows the title, the description and the default icon of the variant', () => {
    render(
      <Alert variant="ai" title="Suggestion">
        Add Arabic product titles.
      </Alert>,
    );
    const alert = screen.getByRole('status');
    expect(alert).toHaveTextContent('Add Arabic product titles.');
    expect(alert.querySelector('svg')).toHaveClass('lucide-sparkles');
  });

  it('keeps the neutral colours for the default variant', () => {
    render(<Alert title="Heads up" />);
    expect(screen.getByRole('status')).toHaveClass('bg-background', 'border-border');
  });
});

describe('Toast', () => {
  it('shows title and description, and the action runs then closes the toast', async () => {
    const onAction = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ToastProvider>
        <Toast
          variant="success"
          title="Order #1042 fulfilled"
          description="Tracking sent on WhatsApp"
          action={{ label: 'Undo', altText: 'Undo fulfilment', onClick: onAction }}
          closeLabel="Close"
          onOpenChange={onOpenChange}
        />
      </ToastProvider>,
    );
    expect(screen.getByText('Order #1042 fulfilled')).toBeInTheDocument();
    expect(screen.getByText('Tracking sent on WhatsApp')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes from the close button named by the caller', async () => {
    const onOpenChange = vi.fn();
    render(
      <ToastProvider>
        <Toast title="Saved" closeLabel="إغلاق" onOpenChange={onOpenChange} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('spins the loading icon only when motion is allowed', () => {
    render(
      <ToastProvider>
        <Toast variant="loading" title="Importing products" closeLabel="Close" />
      </ToastProvider>,
    );
    const toast = screen.getByText('Importing products').closest('li');
    expect(toast?.querySelector('svg')).toHaveClass('motion-safe:animate-spin');
  });
});

describe('Tooltip', () => {
  it('appears when its trigger receives keyboard focus', async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip content="Add to library">
          <button type="button">Add</button>
        </Tooltip>
      </TooltipProvider>,
    );
    await userEvent.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Add to library');
  });
});

describe('Skeleton', () => {
  it('is hidden from assistive technology and follows the Figma shapes', () => {
    const { container } = render(
      <>
        <Skeleton />
        <Skeleton shape="circle" className="size-10" />
        <Skeleton shape="block" />
      </>,
    );
    const [line, circle, block] = [...container.children];
    expect(line).toHaveAttribute('aria-hidden', 'true');
    expect(line).toHaveClass('h-3', 'rounded-sm', 'bg-skeleton');
    expect(circle).toHaveClass('rounded-full', 'size-10');
    expect(block).toHaveClass('h-30', 'rounded-lg');
  });
});

describe('Progress', () => {
  it('exposes its value and fills the indicator by inline size', () => {
    render(<Progress aria-label="Upload" value={60} />);
    const progressBar = screen.getByRole('progressbar', { name: 'Upload' });
    expect(progressBar).toHaveAttribute('aria-valuenow', '60');
    expect(progressBar.firstElementChild).toHaveStyle({ inlineSize: '60%' });
  });

  it('clamps values outside 0 to max', () => {
    const { rerender } = render(<Progress aria-label="Upload" value={140} />);
    expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ inlineSize: '100%' });
    rerender(<Progress aria-label="Upload" value={-5} />);
    expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ inlineSize: '0%' });
  });
});
