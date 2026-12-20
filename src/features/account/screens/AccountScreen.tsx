import * as Application from 'expo-application';
import { useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Linking, StyleSheet } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { RiseInView } from '@/components/motion/RiseInView';
import { LESSON_PROGRESS_PLACEHOLDER } from '@/domain/lessons/lessonProgress';
import { ProfileBackdrop } from '@/features/account/components/ProfileBackdrop';
import { ProfileHeader } from '@/features/account/components/ProfileHeader';
import { ProfileSignoff } from '@/features/account/components/ProfileSignoff';
import { usePhoenixPositionCount } from '@/features/account/components/ProfileTradeCountProvider';
import { useManagePhoenixOneTap } from '@/features/trade/hooks/useManagePhoenixOneTap';
import { TradingWalletRecoveryDialog } from '@/features/account/components/TradingWalletDialogs';
import { EditNameDialog } from '@/features/account/components/EditNameDialog';
import type { DialogOrigin } from '@/components/ui/ConfirmDialog';
import { setDevnetBalancesVisible, useDevnetBalancesVisible } from '@/storage/devnetBalanceVisibility';
import { saveProfileName } from '@/storage/profileName';
import {
  SettingsGroup,
  SettingsRow,
  SettingsToggleRow,
} from '@/features/account/components/SettingsList';
import { FALLBACK_PROFILE_NAME, useAppAuth, useAppProfileJoinedAt, useAppProfileName } from '@/integrations/mwa/useAppAuth';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { TAB_BAR_CLEARANCE } from '@/navigation/tabs/TabBar';
import { showAppToast, toastReason } from '@/storage/appToast';
import { layout, motion } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** Where support goes. Shown in full on the row, so nobody has to open a link to read it. */
const SUPPORT_EMAIL = 'perpal.app@gmail.com';
const X_HANDLE = '@PerpalApp';
const X_URL = 'https://x.com/PerpalApp';

/** Profile identity, support, and account settings. */
export function AccountScreen() {
  const auth = useAppAuth();
  const name = useAppProfileName(auth);
  const joinedAtMs = useAppProfileJoinedAt(auth);
  const wallet = useWalletProvisioning();
  const showDevnet = useDevnetBalancesVisible(wallet.address);
  const session = useTradingSession();
  const manageOneTap = useManagePhoenixOneTap(session);
  const trades = usePhoenixPositionCount();
  const signOutInFlight = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  // The name editor, and the point the pencil was tapped at: it grows out of it and goes back into it.
  const [nameEditOpen, setNameEditOpen] = useState(false);
  const [nameEditFrom, setNameEditFrom] = useState<DialogOrigin | null>(null);
  const [walletActionLoading, setWalletActionLoading] = useState(false);
  const version = Application.nativeApplicationVersion ?? 'Unavailable';

  const confirmRecovery = async () => {
    const recover = session.recover;
    if (walletActionLoading || recover === null) return;
    setWalletActionLoading(true);
    try {
      await recover();
      setRecoveryOpen(false);
    } catch (cause) {
      showAppToast({
        outcome: 'error',
        message: toastReason(cause, 'Wallet recovery unavailable.'),
      });
    } finally {
      setWalletActionLoading(false);
    }
  };

  const handleSignOut = () => {
    if (signOutInFlight.current) return;

    signOutInFlight.current = true;
    setSigningOut(true);

    void auth.logout()
      .catch(() => showAppToast({
        outcome: 'error',
        message: 'Sign out failed. Try again.',
      }))
      .finally(() => {
        signOutInFlight.current = false;
        setSigningOut(false);
      });
  };

  // Memoized because it is a style object handed to four `RiseInView`s: a fresh literal every render
  // would give each of them a new style identity and defeat the layout spring they animate with.
  // Light status bar icons over the violet backdrop, only while this tab is on screen.
  useFocusEffect(useCallback(() => {
    setStatusBarStyle('light');
    return () => setStatusBarStyle('dark');
  }, []));
  const gutterWidth = useContentGutter();
  const gutter = useMemo(
    () => ({ paddingHorizontal: gutterWidth }),
    [gutterWidth],
  );

  const recoveryAction = wallet.status === 'error' || wallet.status === 'needs-recovery'
    ? { label: 'Restore account access', onPress: () => void wallet.retry() }
    : session.recovery !== null
      ? { label: 'Review account recovery', onPress: () => setRecoveryOpen(true) }
      : session.status === 'error' || session.error !== null
        ? { label: 'Retry wallet access', onPress: session.retryRestore }
        : null;
  return (
    <AppScreen background={<ProfileBackdrop />} bleedBottom contentContainerStyle={styles.content}>
      <ProfileHeader
        address={wallet.address}
        name={name ?? FALLBACK_PROFILE_NAME}
        onEditName={auth.accountKey === null ? undefined : (x, y) => {
          setNameEditFrom({ x, y });
          setNameEditOpen(true);
        }}
        stats={{
          progress: LESSON_PROGRESS_PLACEHOLDER,
          trades,
          joinedAtMs,
        }}
      >

        {recoveryAction === null ? null : (
          <RiseInView animateLayout style={gutter}>
            <SettingsGroup title="Needs attention">
              <SettingsRow
                icon="retry"
                label={recoveryAction.label}
                loading={walletActionLoading}
                onPress={recoveryAction.onPress}
              />
            </SettingsGroup>
          </RiseInView>
        )}

        <RiseInView animateLayout delay={motion.rise.stagger} style={gutter}>
          <SettingsGroup title="Support">
            {/* The address is printed on the row rather than hidden behind the label, so it can be
                read and typed elsewhere when no mail client is set up on the device. */}
            <SettingsRow
              accessibilityHint="Opens a new mail draft to Perpal support"
              accessibilityLabel={`Email support at ${SUPPORT_EMAIL}`}
              icon="mail"
              label="Email support"
              onPress={() => void openLink(mailtoUrl(version), 'No mail app on this device.')}
              value={SUPPORT_EMAIL}
            />
            <SettingsRow
              accessibilityHint="Opens the Perpal account on X in your browser"
              accessibilityLabel={`Perpal on X, ${X_HANDLE}`}
              icon="x"
              label="Perpal on X"
              onPress={() => void openLink(X_URL, 'Couldn’t open the link.')}
              value={X_HANDLE}
            />
          </SettingsGroup>
        </RiseInView>

        <RiseInView animateLayout delay={motion.rise.stagger * 2} style={gutter}>
          <SettingsGroup title="Account">
            <SettingsToggleRow
              hint="Shows test SOL and USDC in Portfolio. Trading and transfers stay on mainnet."
              icon="pie"
              label="Show devnet balances"
              onChange={wallet.address === null ? null : (visible) => {
                if (wallet.address && !setDevnetBalancesVisible(wallet.address, visible)) {
                  showAppToast({ outcome: 'error', message: 'Couldn’t save preference' });
                }
              }}
              value={showDevnet}
            />
            {session.phoenixOneTap?.canRevoke ? (
              <SettingsRow
                accessibilityHint="Removes this device’s Phoenix authority and returns unused SOL"
                icon="retry"
                label="Turn off one-tap trading"
                loading={session.phoenixOneTap.managing}
                onPress={() => void manageOneTap(false)}
              />
            ) : null}
            <SettingsRow
              accessibilityHint={auth.walletConnected ? 'Disconnects your wallet on this device' : 'Ends your session on this device'}
              icon="signOut"
              label={auth.walletConnected ? 'Disconnect wallet' : 'Sign out'}
              loading={signingOut}
              onPress={session.phoenixOneTap?.managing ? null : handleSignOut}
              tone="destructive"
            />
          </SettingsGroup>
        </RiseInView>

        <RiseInView animateLayout delay={motion.rise.stagger * 3} style={gutter}>
          <SettingsGroup title="About">
            {/* The build, where iOS keeps it: a row with the number on the right. */}
            <SettingsRow icon="info" label="Version" value={version} />
          </SettingsGroup>
        </RiseInView>
        <ProfileSignoff tabBarClearance={TAB_BAR_CLEARANCE} />
      </ProfileHeader>
      <TradingWalletRecoveryDialog
        error={session.error}
        loading={walletActionLoading}
        onCancel={() => setRecoveryOpen(false)}
        onConfirm={() => void confirmRecovery()}
        recovery={session.recovery}
        visible={recoveryOpen}
      />
      <EditNameDialog
        current={name}
        onCancel={() => setNameEditOpen(false)}
        onSave={(next) => {
          if (auth.accountKey === null) return;
          saveProfileName(auth.accountKey, next);
          setNameEditOpen(false);
          showAppToast({ outcome: 'success', message: 'Name saved' });
        }}
        origin={nameEditFrom}
        visible={nameEditOpen}
      />
    </AppScreen>
  );
}

/**
 * A support draft with the build already in its subject.
 *
 * Carried in the subject rather than asked for in the reply, because the version is the first
 * thing any report needs and the reader should not have to go and find it. Encoded, since a
 * subject travels in a query string and a bare space would truncate it on some clients.
 */
function mailtoUrl(version: string): string {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Perpal support (${version})`)}`;
}

/**
 * Hands a URL to the platform, and says so plainly when nothing can take it.
 *
 * `openURL` rejects rather than returning false when there is no handler — a device with no mail
 * client configured, most often — so a silent failure here would be a row that does nothing when
 * pressed.
 */
async function openLink(url: string, unavailable: string): Promise<void> {
  try {
    await Linking.openURL(url);
  } catch {
    showAppToast({ outcome: 'error', message: unavailable });
  }
}

const styles = StyleSheet.create({
  // The sheet runs to the bottom of the screen, so the scroll content grows to fill it.
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
  },
});
