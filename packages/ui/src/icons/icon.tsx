/**
 * The 79 design-system icons, addressed by their Figma names (`Icon/<name>`).
 * @module ui
 */
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Blocks,
  Bot,
  Building2,
  Calendar,
  ChartColumn,
  ChartPie,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Circle,
  CircleCheck,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  Download,
  Ellipsis,
  ExternalLink,
  Eye,
  File,
  Funnel,
  Gift,
  Globe,
  GripVertical,
  Heart,
  House,
  Image,
  Info,
  KeyRound,
  Languages,
  LayoutDashboard,
  Link,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageSquare,
  Minus,
  Monitor,
  Package,
  Palette,
  PanelLeft,
  Pencil,
  Percent,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Star,
  Store,
  Tag,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Truck,
  Undo2,
  Upload,
  User,
  Users,
  Warehouse,
  Webhook,
  X,
  Zap,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';
import { mergeClassNames } from '../lib/class-names.ts';

/** Figma icon name → lucide component. Keep the Figma names so design and code match. */
export const ICONS = {
  home: House,
  cart: ShoppingCart,
  bag: ShoppingBag,
  tag: Tag,
  box: Package,
  users: Users,
  user: User,
  percent: Percent,
  chart: ChartColumn,
  pie: ChartPie,
  store: Store,
  blocks: Blocks,
  settings: Settings,
  search: Search,
  bell: Bell,
  updown: ChevronsUpDown,
  panel: PanelLeft,
  up: TrendingUp,
  down: TrendingDown,
  cal: Calendar,
  dl: Download,
  upload: Upload,
  more: Ellipsis,
  right: ChevronRight,
  left: ChevronLeft,
  chev: ChevronDown,
  arrowR: ArrowRight,
  arrowL: ArrowLeft,
  dollar: DollarSign,
  eye: Eye,
  target: Target,
  truck: Truck,
  alert: TriangleAlert,
  // eslint-disable-next-line id-denylist -- `info` is the Figma icon name, not a vague variable.
  info: Info,
  undo: Undo2,
  card: CreditCard,
  check: Check,
  x: X,
  plus: Plus,
  minus: Minus,
  ccheck: CircleCheck,
  circle: Circle,
  globe: Globe,
  warehouse: Warehouse,
  sparkles: Sparkles,
  send: Send,
  mail: Mail,
  lock: Lock,
  filter: Funnel,
  sliders: SlidersHorizontal,
  image: Image,
  copy: Copy,
  link: Link,
  ext: ExternalLink,
  palette: Palette,
  shield: Shield,
  file: File,
  pin: MapPin,
  heart: Heart,
  star: Star,
  trash: Trash2,
  pencil: Pencil,
  building: Building2,
  receipt: Receipt,
  languages: Languages,
  zap: Zap,
  msg: MessageSquare,
  phone: Phone,
  clock: Clock,
  refresh: RefreshCw,
  layout: LayoutDashboard,
  monitor: Monitor,
  mobile: Smartphone,
  bot: Bot,
  gift: Gift,
  logout: LogOut,
  key: KeyRound,
  webhook: Webhook,
  grip: GripVertical,
} as const satisfies Record<string, LucideIcon>;

/** A design-system icon name, as named in Figma. */
export type IconName = keyof typeof ICONS;

/**
 * Icons that point in a reading direction and must be mirrored in right-to-left pages.
 * `right` (chevron) means "next" and becomes a left-pointing chevron in Arabic.
 */
export const DIRECTIONAL_ICONS: ReadonlySet<IconName> = new Set<IconName>([
  'arrowL',
  'arrowR',
  'left',
  'right',
  'undo',
  'logout',
  'send',
  'panel',
]);

/** Props of the `Icon` component: lucide props plus the Figma icon name. */
export interface IconProps extends Omit<LucideProps, 'ref'> {
  /** Figma icon name, e.g. `arrowR`. */
  readonly name: IconName;
  /** Accessible label. Without it the icon is decorative and hidden from screen readers. */
  readonly label?: string;
}

/**
 * Renders a design-system icon. Directional icons are mirrored in RTL, and icons
 * without a `label` are hidden from assistive technology.
 *
 * @param props - Icon name, optional label and lucide props (size defaults to 16).
 * @returns The SVG icon.
 * @see mergeClassNames - merges the caller's classes.
 */
export function Icon({
  name,
  label,
  className,
  size = 16,
  strokeWidth = 2,
  ...props
}: IconProps): React.JSX.Element {
  const Glyph = ICONS[name];
  return (
    <Glyph
      size={size}
      strokeWidth={strokeWidth}
      aria-hidden={label === undefined ? true : undefined}
      aria-label={label}
      role={label === undefined ? undefined : 'img'}
      className={mergeClassNames(
        'shrink-0',
        DIRECTIONAL_ICONS.has(name) && 'rtl:-scale-x-100',
        className,
      )}
      {...props}
    />
  );
}
