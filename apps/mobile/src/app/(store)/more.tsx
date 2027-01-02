/**
 * More (screen 224, P6-03): the person, the stores, the admin on the web, and signing out. The
 * design's other entries (inventory, discounts, analytics, online store, point of sale, apps,
 * settings, help) join with their screens; none is shown before it works.
 * @module mobile
 */
import { useI18n } from '@zkzok/i18n/react';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import { ChevronRight, ExternalLink, Store } from 'lucide-react-native';
import { buildAdminUrl } from '../../api/addresses.ts';
import { usePhoneSignOut, usePhoneUser } from '../../auth/use-phone-session.ts';
import { AppText } from '../../components/app-text.tsx';
import { IconTile, ListRow, PhoneCard } from '../../components/card.tsx';
import { PhoneButton } from '../../components/phone-button.tsx';
import { Screen } from '../../components/screen.tsx';
import { readNameInitials } from '../../home/home-figures.ts';
import type { MobileCatalog } from '../../i18n/catalog.ts';
import { useActiveStore } from '../../stores/active-store.tsx';
import { useMyStores } from '../../stores/use-my-stores.ts';
import { useTheme } from '../../theme/theme.tsx';

/**
 * A chevron pointing forward in the reading direction.
 *
 * @returns The icon, mirrored in Arabic.
 */
function ForwardChevron(): React.JSX.Element {
  const theme = useTheme();
  const { locale } = useI18n();
  return (
    <ChevronRight
      color={theme.colors['muted-foreground']}
      size={18}
      style={locale === 'ar' ? { transform: [{ scaleX: -1 }] } : undefined}
    />
  );
}

/**
 * The More tab.
 *
 * @returns The screen.
 */
export default function MoreScreen(): React.JSX.Element {
  const { t } = useI18n<MobileCatalog>();
  const theme = useTheme();
  const router = useRouter();
  const store = useActiveStore();
  const user = usePhoneUser();
  const stores = useMyStores();
  const signOut = usePhoneSignOut();
  return (
    <Screen>
      <AppText variant="heading-h3">{t('mobile.more.title')}</AppText>
      {user.data ? (
        <PhoneCard padded={false}>
          <ListRow
            lead={
              <IconTile>
                <AppText variant="label-small">{readNameInitials(user.data.name)}</AppText>
              </IconTile>
            }
            title={user.data.name}
            detail={user.data.email}
          />
        </PhoneCard>
      ) : null}
      <PhoneCard padded={false}>
        <ListRow
          lead={
            <IconTile>
              <Store color={theme.colors.foreground} size={18} />
            </IconTile>
          }
          title={t('mobile.more.allStores')}
          detail={t('mobile.more.storeCount', {
            current: store.name,
            count: stores.data?.length ?? 1,
          })}
          trailing={<ForwardChevron />}
          onPress={() => {
            router.push('/stores');
          }}
        />
        <ListRow
          divided
          lead={
            <IconTile>
              <ExternalLink color={theme.colors.foreground} size={18} />
            </IconTile>
          }
          title={t('mobile.more.openAdmin')}
          detail={t('mobile.more.openAdminHint')}
          onPress={() => void Linking.openURL(buildAdminUrl('/'))}
        />
      </PhoneCard>
      <PhoneButton
        variant="secondary"
        label={t('mobile.session.signOut')}
        onPress={() => {
          signOut.mutate();
        }}
        busy={signOut.isPending}
      />
    </Screen>
  );
}
