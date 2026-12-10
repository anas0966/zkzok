import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, IconButton } from '../src/components/button.tsx';
import { Checkbox } from '../src/components/checkbox.tsx';
import { Switch } from '../src/components/choice.tsx';
import { Radio, RadioGroup } from '../src/components/radio.tsx';
import { FormField } from '../src/components/form-field.tsx';
import { Input, Textarea } from '../src/components/input.tsx';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../src/components/select.tsx';

describe('Button', () => {
  it('renders a non-submitting button with the Figma default style and calls onClick', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('h-9', 'px-4', 'rounded-md', 'bg-primary', 'text-label-default');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('applies each Figma variant', () => {
    const expected = {
      secondary: 'bg-secondary',
      outline: 'border-input',
      ghost: 'hover:bg-accent',
      destructive: 'bg-destructive',
      ai: 'bg-ai-subtle',
      brand: 'bg-brand',
    } as const;
    for (const [variant, cls] of Object.entries(expected)) {
      const { unmount } = render(
        <Button variant={variant as keyof typeof expected}>{variant}</Button>,
      );
      expect(screen.getByRole('button')).toHaveClass(cls);
      unmount();
    }
  });

  it('does not fire when disabled and shows a leading decorative icon', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled icon="plus" onClick={onClick}>
        Add
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Add' });
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    expect(button.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });

  it('can render a link with button styles', () => {
    render(
      <Button asChild variant="brand">
        <a href="/start">Start</a>
      </Button>,
    );
    expect(screen.getByRole('link', { name: 'Start' })).toHaveClass('bg-brand', 'h-9');
  });
});

describe('IconButton', () => {
  it('uses the label as accessible name and the size classes', () => {
    render(<IconButton icon="bell" label="Notifications" size="lg" variant="outline" />);
    const button = screen.getByRole('button', { name: 'Notifications' });
    expect(button).toHaveClass('size-10', 'border-input');
    expect(button.querySelector('svg')).toHaveAttribute('width', '20');
  });
});

describe('FormField with Input, Textarea and Select', () => {
  it('links the label and helper to the input', () => {
    render(
      <FormField label="Email" helper="We never share it.">
        <Input placeholder="name@example.com" />
      </FormField>,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAccessibleDescription('We never share it.');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks the control invalid and shows the error instead of the helper', () => {
    render(
      <FormField label="Email" helper="Helper" error="Enter a valid email.">
        <Input />
      </FormField>,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a valid email.');
    expect(screen.getByText('Enter a valid email.')).toHaveClass('text-destructive');
    expect(screen.queryByText('Helper')).toBeNull();
  });

  it('pads text away from a leading icon using logical padding', () => {
    render(<Input aria-label="Search" icon="search" />);
    expect(screen.getByRole('textbox', { name: 'Search' })).toHaveClass('ps-9');
  });

  it('renders a textarea with the Figma height', async () => {
    render(
      <FormField label="Note">
        <Textarea />
      </FormField>,
    );
    const textarea = screen.getByLabelText('Note');
    expect(textarea).toHaveClass('min-h-22');
    await userEvent.type(textarea, 'مرحبا');
    expect(textarea).toHaveValue('مرحبا');
  });

  it('renders a select trigger showing its value', () => {
    render(
      <FormField label="Currency">
        <Select defaultValue="jod">
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="jod">JOD</SelectItem>
            <SelectItem value="usd">USD</SelectItem>
          </SelectContent>
        </Select>
      </FormField>,
    );
    expect(screen.getByRole('combobox', { name: 'Currency' })).toHaveTextContent('JOD');
  });
});

describe('Checkbox, Radio and Switch', () => {
  it('toggles a labelled checkbox and supports the indeterminate state', async () => {
    render(<Checkbox label="Remember me" />);
    const box = screen.getByRole('checkbox', { name: 'Remember me' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(screen.getByText('Remember me'));
    expect(box).toHaveAttribute('aria-checked', 'true');
  });

  it('shows indeterminate as mixed', () => {
    render(<Checkbox aria-label="Select all" checked="indeterminate" />);
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute(
      'aria-checked',
      'mixed',
    );
  });

  it('selects one radio at a time', async () => {
    render(
      <RadioGroup aria-label="Plan" defaultValue="basic">
        <Radio value="basic" label="Basic" />
        <Radio value="pro" label="Pro" />
      </RadioGroup>,
    );
    await userEvent.click(screen.getByRole('radio', { name: 'Pro' }));
    expect(screen.getByRole('radio', { name: 'Pro' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Basic' })).toHaveAttribute('aria-checked', 'false');
  });

  it('switches on and mirrors the thumb movement in RTL', async () => {
    render(<Switch label="Cash on delivery" />);
    const control = screen.getByRole('switch', { name: 'Cash on delivery' });
    await userEvent.click(control);
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control.firstElementChild).toHaveClass(
      'data-[state=checked]:translate-x-4',
      'rtl:data-[state=checked]:-translate-x-4',
    );
  });

  it('cannot be changed when disabled', async () => {
    render(<Checkbox label="Locked" disabled />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Locked' }));
    expect(screen.getByRole('checkbox', { name: 'Locked' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });
});
