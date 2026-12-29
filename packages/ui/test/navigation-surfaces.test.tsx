import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../src/components/button.tsx';
import { Card, CardContent, CardFooter, CardHeader } from '../src/components/card.tsx';
import {
  CommandDialogContent,
  Dialog,
  DialogContent,
  DialogTrigger,
} from '../src/components/dialog.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../src/components/dropdown-menu.tsx';
import { EmptyState } from '../src/components/empty-state.tsx';
import { SidebarItem } from '../src/components/sidebar-item.tsx';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../src/components/table.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../src/components/tabs.tsx';

describe('Tabs', () => {
  it('switches panels by click and by arrow keys, styling the active tab', async () => {
    render(
      <Tabs defaultValue="overview">
        <TabsList aria-label="Store">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="orders">Orders</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">Overview panel</TabsContent>
        <TabsContent value="orders">Orders panel</TabsContent>
      </Tabs>,
    );
    expect(screen.getByRole('tablist')).toHaveClass('bg-muted', 'rounded-lg', 'p-0.5');
    const overview = screen.getByRole('tab', { name: 'Overview' });
    expect(overview).toHaveAttribute('aria-selected', 'true');
    expect(overview).toHaveClass('data-[state=active]:bg-background');
    await userEvent.click(screen.getByRole('tab', { name: 'Orders' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Orders panel');
    await userEvent.keyboard('{ArrowLeft}');
    expect(overview).toHaveAttribute('aria-selected', 'true');
  });
});

describe('DropdownMenu', () => {
  it('opens from its trigger, runs an item and shows icons, shortcut and destructive style', async () => {
    const onDuplicate = vi.fn();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button>Actions</Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem icon="copy" shortcut="⌘D" onSelect={onDuplicate}>
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="trash" destructive>
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveClass('bg-popover', 'shadow-md', 'w-59');
    const duplicate = within(menu).getByRole('menuitem', { name: /Duplicate/ });
    expect(within(duplicate).getByText('⌘D')).toHaveClass('ms-auto');
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toHaveClass('text-destructive');
    expect(within(menu).getByRole('separator')).toHaveClass('bg-border');
    await userEvent.click(duplicate);
    expect(onDuplicate).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Dialog', () => {
  it('is named by its title, described, and closes with Esc and with its close button', async () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Close store</Button>
        </DialogTrigger>
        <DialogContent
          title="Close Urban Threads?"
          description="This takes the storefront offline."
          closeLabel="إغلاق"
          footer={<Button variant="destructive">Close store</Button>}
        >
          Body
        </DialogContent>
      </Dialog>,
    );
    const open = (): Promise<void> =>
      userEvent.click(screen.getByRole('button', { name: 'Close store' }));
    await open();
    const dialog = screen.getByRole('dialog', { name: 'Close Urban Threads?' });
    expect(dialog).toHaveAccessibleDescription('This takes the storefront offline.');
    expect(dialog).toHaveClass('rounded-xl', 'bg-popover', 'shadow-lg');
    expect(within(dialog).getByText('Body')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('frames the command palette: named but untitled on screen, no close button, Esc closes', async () => {
    render(
      <Dialog defaultOpen>
        <CommandDialogContent title="Search the store">
          <input aria-label="Search" />
        </CommandDialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Search the store' });
    expect(within(dialog).getByText('Search the store')).toHaveClass('sr-only');
    expect(within(dialog).queryByRole('button')).toBeNull();
    expect(dialog).toHaveClass('w-160', 'max-w-[calc(100vw-2rem)]');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays within the screen whatever width its caller asks for (P4-13)', () => {
    render(
      <Dialog open>
        <DialogContent title="Edit" closeLabel="Close" className="w-190 max-w-4xl">
          Body
        </DialogContent>
      </Dialog>,
    );
    // A phone narrower than the dialog: the screen's bound wins over the caller's max width.
    const dialog = screen.getByRole('dialog', { name: 'Edit' });
    expect(dialog).toHaveClass('w-190', 'max-w-[calc(100vw-2rem)]');
    expect(dialog).not.toHaveClass('max-w-4xl');
  });
});

describe('SidebarItem', () => {
  it('marks the active page and shows the count', () => {
    render(
      <nav>
        <SidebarItem icon="home" href="/" active>
          Home
        </SidebarItem>
        <SidebarItem icon="cart" href="/orders" count={8}>
          Orders
        </SidebarItem>
      </nav>,
    );
    const home = screen.getByRole('link', { name: 'Home' });
    expect(home).toHaveAttribute('aria-current', 'page');
    expect(home).toHaveClass('bg-sidebar-accent', 'text-body-medium');
    const orders = screen.getByRole('link', { name: /Orders/ });
    expect(orders).not.toHaveAttribute('aria-current');
    expect(orders).toHaveClass('text-secondary-foreground', 'hover:bg-sidebar-accent');
    expect(within(orders).getByText('8')).toHaveClass('text-label-small');
  });

  it('wraps a router link with asChild and keeps the icon', () => {
    render(
      <SidebarItem icon="settings" asChild>
        <a href="/settings" data-router="yes">
          Settings
        </a>
      </SidebarItem>,
    );
    const link = screen.getByRole('link', { name: 'Settings' });
    expect(link).toHaveAttribute('data-router', 'yes');
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(link).toHaveClass('h-8', 'rounded-sm');
  });
});

describe('Card', () => {
  it('lays out header, content and footer with the shared surface styles', () => {
    render(
      <Card>
        <CardHeader title="Payments" description="Bank transfer and cash on delivery" />
        <CardContent>Content</CardContent>
        <CardFooter>
          <Button>Save</Button>
        </CardFooter>
      </Card>,
    );
    expect(screen.getByRole('heading', { name: 'Payments' })).toHaveClass('text-heading-h5');
    expect(screen.getByText('Bank transfer and cash on delivery')).toHaveClass(
      'text-muted-foreground',
    );
    const footer = screen.getByRole('button', { name: 'Save' }).parentElement;
    expect(footer).toHaveClass('justify-end', 'border-t', 'mt-auto');
    expect(footer?.parentElement).toHaveClass('rounded-xl', 'bg-card', 'shadow-xs');
  });
});

describe('EmptyState', () => {
  it('shows the icon, the title, the description and the actions', () => {
    render(
      <EmptyState
        icon="box"
        title="No orders yet"
        description="When customers buy something, their orders show up here."
        actions={<Button>Create order</Button>}
      />,
    );
    const title = screen.getByRole('heading', { name: 'No orders yet' });
    const container = title.parentElement;
    expect(container).toHaveClass('border-dashed', 'text-center');
    expect(container?.querySelector('svg')).toHaveClass('lucide-package');
    expect(screen.getByRole('button', { name: 'Create order' })).toBeInTheDocument();
  });
});

describe('Table', () => {
  it('renders header and body cells aligned to the inline start', () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Customer</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Ahmad Saleh</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole('table').parentElement).toHaveClass('rounded-lg', 'border');
    expect(screen.getByRole('columnheader', { name: 'Customer' })).toHaveClass(
      'h-10',
      'text-start',
      'bg-muted/50',
    );
    expect(screen.getByRole('cell', { name: 'Ahmad Saleh' })).toHaveClass('h-13', 'px-4');
  });
});

describe('Table scrolling (P1-11)', () => {
  it('lets the keyboard reach the scrolling area, named by its label', async () => {
    render(
      <Table label="Team">
        <TableBody>
          <TableRow>
            <TableCell>Ahmad Saleh</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    await userEvent.tab();
    expect(screen.getByRole('region', { name: 'Team' })).toHaveFocus();
  });

  it('stays focusable without a label, but is not a named region', () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>Ahmad Saleh</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('table').parentElement).toHaveAttribute('tabindex', '0');
  });
});
