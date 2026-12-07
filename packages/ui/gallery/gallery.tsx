/**
 * The gallery page: one section per group of components, each with every Figma variant.
 * Section ids are stable; the Playwright tests and reference screenshots use them.
 * @module ui-gallery
 */
import type { ReactNode } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  FormField,
  Icon,
  IconButton,
  Input,
  Progress,
  Radio,
  RadioGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SidebarItem,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Toast,
  Tooltip,
} from '../src/index.ts';
import type { GalleryCopy } from './copy.ts';

/** Props of `GallerySection`. */
interface GallerySectionProps {
  /** Stable id used by tests and screenshots. */
  readonly id: string;
  /** Section heading. */
  readonly title: string;
  /** The components. */
  readonly children: ReactNode;
}

/**
 * A titled block of the gallery.
 *
 * @param props - Id, title and content.
 * @returns The section.
 */
function GallerySection({ id, title, children }: GallerySectionProps): React.JSX.Element {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex flex-col gap-4 p-6">
      <h2 id={`${id}-title`} className="text-heading-h4 text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Props of `Gallery`. */
export interface GalleryProps {
  /** Text in the current language. */
  readonly copy: GalleryCopy;
  /** Whether the dark theme is on. */
  readonly darkTheme: boolean;
  /** Switches to the other language. */
  readonly onToggleLocale: () => void;
  /** Turns the dark theme on or off. */
  readonly onToggleTheme: (dark: boolean) => void;
}

/**
 * Renders all P0-10 components with the given text.
 *
 * @param props - The text dictionary, the theme and the two switches.
 * @returns The gallery page.
 */
export function Gallery({
  copy,
  darkTheme,
  onToggleLocale,
  onToggleTheme,
}: GalleryProps): React.JSX.Element {
  return (
    <main className="mx-auto flex max-w-5xl flex-col divide-y divide-border">
      <header className="flex flex-wrap items-end justify-between gap-4 p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h2 text-foreground">{copy.pageTitle}</h1>
          <p className="text-body-default text-muted-foreground">{copy.pageIntro}</p>
        </div>
        <div className="flex items-center gap-4">
          <Switch label={copy.darkTheme} checked={darkTheme} onCheckedChange={onToggleTheme} />
          <Button
            variant="outline"
            icon="languages"
            lang={copy.otherLanguageCode}
            onClick={onToggleLocale}
          >
            {copy.otherLanguage}
          </Button>
        </div>
      </header>

      <GallerySection id="buttons" title={copy.buttons}>
        <div className="flex flex-wrap items-center gap-3">
          <Button>{copy.save}</Button>
          <Button variant="secondary">{copy.secondary}</Button>
          <Button variant="outline">{copy.outline}</Button>
          <Button variant="ghost">{copy.ghost}</Button>
          <Button variant="destructive" icon="trash">
            {copy.delete}
          </Button>
          <Button variant="ai" icon="sparkles">
            {copy.askAi}
          </Button>
          <Button variant="brand">{copy.start}</Button>
          <Button disabled>{copy.save}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" data-testid="directional-button">
            {copy.next}
            <Icon name="arrowR" data-testid="directional-icon" />
          </Button>
          <IconButton icon="bell" label={copy.notifications} size="sm" />
          <IconButton icon="bell" label={copy.notifications} variant="outline" />
          <IconButton icon="sparkles" label={copy.askAi} variant="ai" size="lg" />
          <IconButton icon="plus" label={copy.save} variant="default" />
        </div>
      </GallerySection>

      <GallerySection id="forms" title={copy.forms}>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={copy.email} helper={copy.emailHelper}>
            <Input type="email" placeholder="name@example.com" dir="ltr" />
          </FormField>
          <FormField label={copy.phone} error={copy.phoneError}>
            <Input type="tel" defaultValue="0912" dir="ltr" />
          </FormField>
          <FormField label={copy.search}>
            <Input icon="search" data-testid="search-input" />
          </FormField>
          <FormField label={copy.currency}>
            <Select defaultValue="syp">
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="syp">SYP</SelectItem>
                <SelectItem value="sar">SAR</SelectItem>
                <SelectItem value="usd">USD</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={copy.note} className="sm:col-span-2">
            <Textarea />
          </FormField>
        </div>
        <div className="flex flex-wrap items-start gap-8">
          <div className="flex flex-col gap-3">
            <Checkbox label={copy.remember} defaultChecked />
            <Checkbox label={copy.remember} checked="indeterminate" />
            <Checkbox label={copy.remember} disabled />
          </div>
          <RadioGroup aria-label={copy.plan} defaultValue="pro">
            <Radio value="basic" label={copy.basic} />
            <Radio value="pro" label={copy.pro} />
          </RadioGroup>
          <div className="flex flex-col gap-3">
            <Switch label={copy.cod} defaultChecked data-testid="switch-on" />
            <Switch label={copy.cod} />
          </div>
        </div>
      </GallerySection>

      <GallerySection id="display" title={copy.display}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{copy.newLabel}</Badge>
          <Badge variant="secondary">{copy.secondary}</Badge>
          <Badge variant="outline">{copy.outline}</Badge>
          <Badge variant="success" icon="check">
            {copy.paid}
          </Badge>
          <Badge variant="warning">{copy.pending}</Badge>
          <Badge variant="destructive">{copy.failed}</Badge>
          <Badge variant="info">{copy.refunded}</Badge>
          <Badge variant="ai" icon="sparkles">
            {copy.aiDraft}
          </Badge>
        </div>
        <div className="flex items-center gap-3">
          <Avatar initials="AS" size="sm" />
          <Avatar initials="AS" />
          <Avatar initials="AS" size="lg" />
        </div>
        <Alert variant="warning" title={copy.alertTitle}>
          {copy.alertBody}
        </Alert>
        <Alert variant="ai" title={copy.aiTitle}>
          {copy.aiBody}
        </Alert>
        <Progress value={60} aria-label={copy.upload} data-testid="progress" />
        <div className="flex items-center gap-3" aria-busy="true">
          <Skeleton shape="circle" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="w-2/3" />
            <Skeleton />
          </div>
        </div>
        <div>
          <Tooltip content={copy.tooltip}>
            <Button variant="outline">{copy.tooltipTrigger}</Button>
          </Tooltip>
        </div>
        <Toast
          variant="success"
          title={copy.toastTitle}
          description={copy.toastBody}
          action={{ label: copy.undo, altText: copy.undoAlt, onClick: () => undefined }}
          closeLabel={copy.close}
          duration={Number.POSITIVE_INFINITY}
        />
      </GallerySection>

      <GallerySection id="navigation" title={copy.navigation}>
        <Tabs defaultValue="overview">
          <TabsList aria-label={copy.storeTabs}>
            <TabsTrigger value="overview">{copy.overview}</TabsTrigger>
            <TabsTrigger value="orders">{copy.orders}</TabsTrigger>
            <TabsTrigger value="products">{copy.products}</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="pt-3 text-body-default">
            {copy.overviewPanel}
          </TabsContent>
          <TabsContent value="orders" className="pt-3 text-body-default">
            {copy.ordersPanel}
          </TabsContent>
          <TabsContent value="products" className="pt-3 text-body-default">
            {copy.productsPanel}
          </TabsContent>
        </Tabs>
        <div className="flex flex-wrap gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" icon="more">
                {copy.actions}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem icon="copy" shortcut="⌘D">
                {copy.duplicate}
              </DropdownMenuItem>
              <DropdownMenuItem icon="link">{copy.share}</DropdownMenuItem>
              <DropdownMenuItem icon="box">{copy.archive}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon="trash" destructive>
                {copy.delete}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="destructive">{copy.closeStore}</Button>
            </DialogTrigger>
            <DialogContent
              title={copy.closeStoreTitle}
              description={copy.closeStoreBody}
              closeLabel={copy.close}
              footer={
                <>
                  <Button variant="outline">{copy.cancel}</Button>
                  <Button variant="destructive">{copy.closeStore}</Button>
                </>
              }
            />
          </Dialog>
        </div>
        <nav
          aria-label={copy.sidebar}
          className="flex w-60 flex-col gap-0.5 rounded-lg bg-sidebar p-2"
        >
          <SidebarItem icon="home" href="#home" active>
            {copy.home}
          </SidebarItem>
          <SidebarItem icon="cart" href="#orders" count={8}>
            {copy.orders}
          </SidebarItem>
          <SidebarItem icon="tag" href="#products">
            {copy.products}
          </SidebarItem>
          <SidebarItem icon="settings" href="#settings">
            {copy.settings}
          </SidebarItem>
        </nav>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title={copy.cardTitle} description={copy.cardBody} />
            <CardContent>
              <Switch label={copy.cod} defaultChecked />
            </CardContent>
            <CardFooter>
              <Button variant="outline">{copy.cancel}</Button>
              <Button>{copy.save}</Button>
            </CardFooter>
          </Card>
          <EmptyState
            title={copy.emptyTitle}
            description={copy.emptyBody}
            actions={
              <>
                <Button variant="outline">{copy.importOrders}</Button>
                <Button>{copy.createOrder}</Button>
              </>
            }
          />
        </div>
        <Table aria-label={copy.customers}>
          <TableHeader>
            <TableRow>
              <TableHead>{copy.customer}</TableHead>
              <TableHead>{copy.total}</TableHead>
              <TableHead>{copy.status}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow>
              <TableCell>Ahmad Saleh</TableCell>
              <TableCell>$49.00</TableCell>
              <TableCell>
                <Badge variant="success">{copy.paid}</Badge>
              </TableCell>
            </TableRow>
            <TableRow>
              <TableCell>Sara Khoury</TableCell>
              <TableCell>$120.00</TableCell>
              <TableCell>
                <Badge variant="warning">{copy.pending}</Badge>
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </GallerySection>
    </main>
  );
}
