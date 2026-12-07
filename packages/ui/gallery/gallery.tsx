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
import { useI18n } from '@zkzok/i18n/react';
import type { GalleryCatalog } from './messages.ts';
import {
  SAMPLE_CURRENCIES,
  SAMPLE_EMAIL,
  SAMPLE_INITIALS,
  SAMPLE_ORDER_NUMBER,
  SAMPLE_ORDERS,
  SAMPLE_PHONE,
  SAMPLE_SHORTCUT,
} from './sample-data.ts';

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
  /** Whether the dark theme is on. */
  readonly darkTheme: boolean;
  /** Turns the dark theme on or off. */
  readonly onToggleTheme: (dark: boolean) => void;
}

/**
 * Renders all P0-10 components, with text from the gallery and shared translations.
 *
 * @param props - The theme and its switch.
 * @returns The gallery page.
 */
export function Gallery({ darkTheme, onToggleTheme }: GalleryProps): React.JSX.Element {
  const { t, locale, setLocale, formatCurrency } = useI18n<GalleryCatalog>();
  const otherLocale = locale === 'ar' ? 'en' : 'ar';
  return (
    <main className="mx-auto flex max-w-5xl flex-col divide-y divide-border">
      <header className="flex flex-wrap items-end justify-between gap-4 p-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-heading-h2 text-foreground">{t('gallery.pageTitle')}</h1>
          <p className="text-body-default text-muted-foreground">{t('gallery.pageIntro')}</p>
        </div>
        <div className="flex items-center gap-4">
          <Switch
            label={t('gallery.darkTheme')}
            checked={darkTheme}
            onCheckedChange={onToggleTheme}
          />
          <Button
            variant="outline"
            icon="languages"
            lang={otherLocale}
            onClick={() => {
              setLocale(otherLocale);
            }}
          >
            {t('gallery.otherLanguage')}
          </Button>
        </div>
      </header>

      <GallerySection id="buttons" title={t('gallery.buttons')}>
        <div className="flex flex-wrap items-center gap-3">
          <Button>{t('common.save')}</Button>
          <Button variant="secondary">{t('gallery.secondary')}</Button>
          <Button variant="outline">{t('gallery.outline')}</Button>
          <Button variant="ghost">{t('gallery.ghost')}</Button>
          <Button variant="destructive" icon="trash">
            {t('common.delete')}
          </Button>
          <Button variant="ai" icon="sparkles">
            {t('gallery.askAi')}
          </Button>
          <Button variant="brand">{t('gallery.start')}</Button>
          <Button disabled>{t('common.save')}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" data-testid="directional-button">
            {t('common.next')}
            <Icon name="arrowR" data-testid="directional-icon" />
          </Button>
          <IconButton icon="bell" label={t('gallery.notifications')} size="sm" />
          <IconButton icon="bell" label={t('gallery.notifications')} variant="outline" />
          <IconButton icon="sparkles" label={t('gallery.askAi')} variant="ai" size="lg" />
          <IconButton icon="plus" label={t('common.save')} variant="default" />
        </div>
      </GallerySection>

      <GallerySection id="forms" title={t('gallery.forms')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label={t('gallery.email')} helper={t('gallery.emailHelper')}>
            <Input type="email" placeholder={SAMPLE_EMAIL} dir="ltr" />
          </FormField>
          <FormField label={t('gallery.phone')} error={t('gallery.phoneError')}>
            <Input type="tel" defaultValue={SAMPLE_PHONE} dir="ltr" />
          </FormField>
          <FormField label={t('gallery.search')}>
            <Input icon="search" data-testid="search-input" />
          </FormField>
          <FormField label={t('gallery.currency')}>
            <Select defaultValue="SYP">
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SAMPLE_CURRENCIES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FormField>
          <FormField label={t('gallery.note')} className="sm:col-span-2">
            <Textarea />
          </FormField>
        </div>
        <div className="flex flex-wrap items-start gap-8">
          <div className="flex flex-col gap-3">
            <Checkbox label={t('gallery.remember')} defaultChecked />
            <Checkbox label={t('gallery.remember')} checked="indeterminate" />
            <Checkbox label={t('gallery.remember')} disabled />
          </div>
          <RadioGroup aria-label={t('gallery.plan')} defaultValue="pro">
            <Radio value="basic" label={t('gallery.basic')} />
            <Radio value="pro" label={t('gallery.pro')} />
          </RadioGroup>
          <div className="flex flex-col gap-3">
            <Switch
              label={t('payment.method', { method: 'cash_on_delivery' })}
              defaultChecked
              data-testid="switch-on"
            />
            <Switch label={t('payment.method', { method: 'cash_on_delivery' })} />
          </div>
        </div>
      </GallerySection>

      <GallerySection id="display" title={t('gallery.display')}>
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{t('gallery.newLabel')}</Badge>
          <Badge variant="secondary">{t('gallery.secondary')}</Badge>
          <Badge variant="outline">{t('gallery.outline')}</Badge>
          <Badge variant="success" icon="check">
            {t('order.status', { status: 'paid' })}
          </Badge>
          <Badge variant="warning">{t('order.status', { status: 'pending' })}</Badge>
          <Badge variant="destructive">{t('gallery.failed')}</Badge>
          <Badge variant="info">{t('order.status', { status: 'refunded' })}</Badge>
          <Badge variant="ai" icon="sparkles">
            {t('gallery.aiDraft')}
          </Badge>
        </div>
        <div className="flex items-center gap-3">
          <Avatar initials={SAMPLE_INITIALS} size="sm" />
          <Avatar initials={SAMPLE_INITIALS} />
          <Avatar initials={SAMPLE_INITIALS} size="lg" />
        </div>
        <Alert variant="warning" title={t('gallery.alertTitle')}>
          {t('gallery.alertBody', { number: SAMPLE_ORDER_NUMBER })}
        </Alert>
        <Alert variant="ai" title={t('gallery.aiTitle')}>
          {t('gallery.aiBody')}
        </Alert>
        <Progress value={60} aria-label={t('gallery.upload')} data-testid="progress" />
        <div className="flex items-center gap-3" aria-busy="true">
          <Skeleton shape="circle" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="w-2/3" />
            <Skeleton />
          </div>
        </div>
        <div>
          <Tooltip content={t('gallery.tooltip')}>
            <Button variant="outline">{t('gallery.tooltipTrigger')}</Button>
          </Tooltip>
        </div>
        <Toast
          variant="success"
          title={t('gallery.toastTitle', { number: SAMPLE_ORDER_NUMBER })}
          description={t('gallery.toastBody')}
          action={{
            label: t('common.undo'),
            altText: t('gallery.undoAlt'),
            onClick: () => undefined,
          }}
          closeLabel={t('common.close')}
          duration={Number.POSITIVE_INFINITY}
        />
      </GallerySection>

      <GallerySection id="navigation" title={t('gallery.navigation')}>
        <Tabs defaultValue="overview">
          <TabsList aria-label={t('gallery.storeTabs')}>
            <TabsTrigger value="overview">{t('gallery.overview')}</TabsTrigger>
            <TabsTrigger value="orders">{t('gallery.orders')}</TabsTrigger>
            <TabsTrigger value="products">{t('gallery.products')}</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="pt-3 text-body-default">
            {t('gallery.overviewPanel')}
          </TabsContent>
          <TabsContent value="orders" className="pt-3 text-body-default">
            {t('gallery.ordersPanel')}
          </TabsContent>
          <TabsContent value="products" className="pt-3 text-body-default">
            {t('gallery.productsPanel')}
          </TabsContent>
        </Tabs>
        <div className="flex flex-wrap gap-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" icon="more">
                {t('common.actions')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem icon="copy" shortcut={SAMPLE_SHORTCUT}>
                {t('gallery.duplicate')}
              </DropdownMenuItem>
              <DropdownMenuItem icon="link">{t('gallery.share')}</DropdownMenuItem>
              <DropdownMenuItem icon="box">{t('gallery.archive')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem icon="trash" destructive>
                {t('common.delete')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="destructive">{t('gallery.closeStore')}</Button>
            </DialogTrigger>
            <DialogContent
              title={t('gallery.closeStoreTitle')}
              description={t('gallery.closeStoreBody')}
              closeLabel={t('common.close')}
              footer={
                <>
                  <Button variant="outline">{t('common.cancel')}</Button>
                  <Button variant="destructive">{t('gallery.closeStore')}</Button>
                </>
              }
            />
          </Dialog>
        </div>
        <nav
          aria-label={t('gallery.sidebar')}
          className="flex w-60 flex-col gap-0.5 rounded-lg bg-sidebar p-2"
        >
          <SidebarItem icon="home" href="#home" active>
            {t('gallery.home')}
          </SidebarItem>
          <SidebarItem icon="cart" href="#orders" count={8}>
            {t('gallery.orders')}
          </SidebarItem>
          <SidebarItem icon="tag" href="#products">
            {t('gallery.products')}
          </SidebarItem>
          <SidebarItem icon="settings" href="#settings">
            {t('gallery.settings')}
          </SidebarItem>
        </nav>
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardHeader title={t('gallery.cardTitle')} description={t('gallery.cardBody')} />
            <CardContent>
              <Switch label={t('payment.method', { method: 'cash_on_delivery' })} defaultChecked />
            </CardContent>
            <CardFooter>
              <Button variant="outline">{t('common.cancel')}</Button>
              <Button>{t('common.save')}</Button>
            </CardFooter>
          </Card>
          <EmptyState
            title={t('gallery.emptyTitle')}
            description={t('gallery.emptyBody')}
            actions={
              <>
                <Button variant="outline">{t('gallery.importOrders')}</Button>
                <Button>{t('gallery.createOrder')}</Button>
              </>
            }
          />
        </div>
        <Table aria-label={t('gallery.customers')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('gallery.customer')}</TableHead>
              <TableHead>{t('gallery.total')}</TableHead>
              <TableHead>{t('gallery.status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SAMPLE_ORDERS.map((order) => (
              <TableRow key={order.customer}>
                <TableCell>{order.customer}</TableCell>
                <TableCell>{formatCurrency(order.total, 'USD')}</TableCell>
                <TableCell>
                  <Badge variant={order.status === 'paid' ? 'success' : 'warning'}>
                    {t('order.status', { status: order.status })}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </GallerySection>
    </main>
  );
}
