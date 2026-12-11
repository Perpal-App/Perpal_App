import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { useEffect, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, LayoutAnimationConfig, useReducedMotion } from 'react-native-reanimated';

import { Collapsible } from '@/components/motion/Collapsible';
import { MorphView } from '@/components/motion/MorphView';
import { useActionCardLock } from '@/components/ui/ActionCard';
import { formatPerpPrice, parseAmount } from '@/domain/money/amount';
import {
  positionSizeEstimate,
  usdCentsText,
} from '@/features/trade/components/PhoenixOrderTicketFormatting';
import { AmountKeypad } from '@/features/trade/components/orderTicket/AmountKeypad';
import { CollateralCard } from '@/features/trade/components/orderTicket/CollateralCard';
import { entryAmount } from '@/features/trade/components/orderTicket/keypadEntry';
import { LeverageEditor } from '@/features/trade/components/orderTicket/LeverageEditor';
import { OPTION_TEXT_SCALE, OptionCard } from '@/features/trade/components/orderTicket/OptionCard';
import { OrderPlacedCard } from '@/features/trade/components/orderTicket/OrderPlacedCard';
import { PercentPresets } from '@/features/trade/components/orderTicket/PercentPresets';
import { ProtectionEditor } from '@/features/trade/components/orderTicket/ProtectionEditor';
import { TradingWalletTicketState } from '@/features/trade/components/orderTicket/TradingWalletTicketState';
import { entryBaseUnits, orderBlock } from '@/features/trade/components/orderTicket/orderBlock';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { TicketBalanceState } from '@/features/trade/components/orderTicket/TicketBalanceState';
import { TicketFigure } from '@/features/trade/components/orderTicket/TicketFigure';
import { TicketOrderNotices, TicketOrderQuote } from '@/features/trade/components/orderTicket/TicketOrderQuote';
import { TicketPrimaryAction } from '@/features/trade/components/orderTicket/TicketPrimaryAction';
import { ticketTone } from '@/features/trade/components/orderTicket/ticketTone';
import {
  marketOrderDraft,
  presetEntry,
  useOrderTicketDraft,
} from '@/features/trade/hooks/useOrderTicketDraft';
import { usePhoenixOrderFlow } from '@/features/trade/hooks/usePhoenixOrderFlow';
import { useManagePhoenixOneTap } from '@/features/trade/hooks/useManagePhoenixOneTap';
import { usePhoenixTicketAccount } from '@/features/trade/hooks/usePhoenixTicketAccount';
import { useTicketEditing } from '@/features/trade/hooks/useTicketEditing';
import { minimumPhoenixOrderNotional } from '@/integrations/perps/phoenix/phoenixOrderValidation';
import {
  isPhoenixPriceCurrent, type PhoenixMarket, type PhoenixMarketSnapshot,
} from '@/integrations/perps/phoenix/phoenixMarketData';
import type { PhoenixOrderSide } from '@/integrations/perps/phoenix/phoenixOrder';
import { supportsPhoenixOneTap } from '@/integrations/perps/phoenix/phoenixPositionAuthority';
import { light, motion, spacing, typography } from '@/theme/tokens';
import { textCap } from '@/theme/density';

/**
 * The order ticket: how much and at what leverage, for a side already chosen, placed with one press.
 *
 * The side comes from the market's Buy / Sell pair and is fixed for the ticket's life; the order is always
 * an opening market order. It is laid out the way it is decided, with no gaps between groups that carry
 * nothing: the amount at the top in the field the keypad writes into, leverage under it, the size they come
 * to, then the presets, the keypad and the action at the bottom, under the thumb. The action names the side
 * (`Long` or `Short`). A fresh wallet goes through activation before it can approve the order.
 *
 * The options open where they stand. Tapping one turns that card into its editor in place — its header
 * does not move — and everything below it springs aside: the leverage card grows into the room the keypad
 * leaves, and the auto-close card opens above the keypad, which stays exactly where it was and types its
 * prices instead of the amount. Every moving part is a `MorphView` on the one morph spring, so the whole
 * change lands together, starting on the frame of the tap.
 *
 * This component wires rather than draws. The account is `usePhoenixTicketAccount`, the entry
 * `useOrderTicketDraft`, what is open and where the keypad writes `useTicketEditing`, and everything from
 * pricing to signature `usePhoenixOrderFlow`. The contract holding them together is `reset`: every edit
 * calls it beside the change, so an order being priced never outlives the inputs it was priced for.
 */
export function PhoenixOrderTicket(props: {
  readonly apiOrigin: string;
  readonly centralState: string;
  readonly market: PhoenixMarket;
  /** Opens the deposit form, for a deposit that cannot be paid. Omit where there is nowhere to go. */
  readonly onRequestFunding?: (() => void) | undefined;
  readonly programId: string;
  readonly rpcUrl: string;
  readonly side: PhoenixOrderSide;
  readonly snapshot: PhoenixMarketSnapshot;
  readonly usdcMint: string;
  readonly vault: string;
}) {
  const ticket = useOrderTicketDraft(props.market.maxLeverage);
  const { clearAfterOrder, draft, restart, setPreset } = ticket;
  const [protectionOpen, setProtectionOpen] = useState(false);
  const account = usePhoenixTicketAccount({
    apiOrigin: props.apiOrigin,
    market: props.market,
    rpcUrl: props.rpcUrl,
  });
  const { session } = account;
  const oneTap = session.phoenixOneTap;
  const manageOneTap = useManagePhoenixOneTap(session);
  const reduceMotion = useReducedMotion();

  const flow = usePhoenixOrderFlow({
    draft: marketOrderDraft(draft, props.side),
    market: props.market,
    onOrderSubmitted: clearAfterOrder,
    portfolioState: account.portfolioState,
    recovery: account.recovery,
    snapshot: props.snapshot,
    walletSolLamports: account.walletSolLamports,
    venue: {
      apiOrigin: props.apiOrigin,
      centralState: props.centralState,
      programId: props.programId,
      rpcUrl: props.rpcUrl,
      usdcMint: props.usdcMint,
      vault: props.vault,
    },
  });
  const { phase, placed, quote, quoteError, reset } = flow;
  const busy = phase === 'preparing' || phase === 'submitting';
  // The card cannot be dragged or tapped away while an order is being priced and signed.
  useActionCardLock(busy || oneTap?.managing === true);
  const editing = useTicketEditing({
    actions: ticket,
    disabled: false,
    draft,
    onEdit: reset,
  });

  // A new market or a new identity starts the ticket over, and abandons anything in flight for the old one.
  useEffect(() => {
    reset();
    restart(props.market.maxLeverage);
    editing.close();
    setProtectionOpen(false);
    return flow.abortPending;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- market or identity change only
  }, [props.market.maxLeverage, props.market.venueRef, session.mainWalletAddress, session.status]);

  if (session.status !== 'ready' || session.mainWalletAddress === null || session.signer === null) {
    return (
      <TradingWalletTicketState
        baseAsset={props.market.baseAsset}
        onRetry={session.retryRestore}
        status={session.status}
      />
    );
  }
  if (!account.settled || account.portfolio === null) {
    return (
      <TicketBalanceState
        failed={account.portfolioState.failed}
        onRetry={account.portfolioState.refresh}
      />
    );
  }

  const { availableBaseUnits: available, marginMode, portfolio, position } = account;
  const { editor } = editing;
  const mark = props.snapshot.price;
  const markFresh = isPhoenixPriceCurrent(props.snapshot);
  const markText = formatPerpPrice(quote === null ? mark : parseAmount(quote.bookPrice ?? quote.markPrice, 10));
  const collateral = entryAmount(draft.entry);
  const size = positionSizeEstimate(collateral, draft.leverage);
  const committed = entryBaseUnits(draft.entry);
  const opposite = position !== undefined && position.side !== props.side;
  const reducing = opposite && committed !== null &&
    committed * BigInt(draft.leverage) * 10n ** 14n <= parseAmount(position.amount, 10).baseUnits * mark.baseUnits;
  const cannotFund = account.cannotFund && !opposite;
  const draftBlock = orderBlock({
    availableBaseUnits: reducing ? null : available,
    entry: draft.entry,
    minimum: {
      baseUnits: minimumPhoenixOrderNotional(props.market, props.snapshot.price),
      leverage: draft.leverage,
    },
  });
  const quotePending = portfolio.initialized && quote === null && draftBlock === null;
  const quoteLoading = quotePending && quoteError === null;
  const block = draftBlock ?? (quotePending && !busy && quoteError !== null ? 'Order unavailable' : null);
  const tone = ticketTone(props.side);
  // The placed confirmation over the form takes it out of the accessibility tree. `accessibilityViewIsModal`
  // on the covering layer does that for VoiceOver alone; TalkBack reads straight through an absolute view.
  const covered = placed !== null;

  const pickPreset = (percent: number) => {
    if (available === null) return;
    reset();
    setPreset(percent, presetEntry(available, percent, percent === 100 ? 6 : 2));
  };

  const place = () => {
    editing.close();
    void flow.place();
  };

  return (
    // Two boxes, so the form can leave the accessibility tree without taking what covers it along. The
    // outer one has no layout of its own; the form is its only in-flow child, so a layer at `inset: 0` of it
    // is exactly the form's size.
    //
    // The form fades up as a whole when it arrives, so taking over from the balance placeholder, which can
    // still be showing while the card rises, is a fade rather than a swap.
    <Animated.View
      {...(reduceMotion ? null : { entering: FadeIn.duration(motion.rowSwap.fadeMs) })}
      style={styles.root}
    >
      {/* Nothing plays on the first paint: the ticket arrives inside a card that is itself arriving, and
          sections fading in behind that would read as the form loading in pieces. */}
      <LayoutAnimationConfig skipEntering skipExiting>
        {/* Takes no touches while covered by the placed confirmation or while an order is in flight. */}
        <Animated.View
          accessibilityElementsHidden={covered || busy}
          importantForAccessibility={covered || busy ? 'no-hide-descendants' : 'auto'}
          // Locked while the order is priced and signed: an edit then would abort the request mid-signature.
          // The action itself shows the wait.
          pointerEvents={covered || busy ? 'none' : 'auto'}
          style={styles.form}
        >
          <MorphView style={[styles.top, editor === 'leverage' && styles.grow]}>
            {cannotFund ? null : (
              <CollateralCard
                available={available === null ? '--' : usdCentsText(available)}
                entry={draft.entry}
                label="Collateral"
                onPress={editor === null ? undefined : editing.close}
                over={!reducing && available !== null && committed !== null && committed > available}
                rejectSignal={editing.rejectSignal}
              />
            )}
            <OptionCard
              accessibilityHint="Opens leverage"
              expanded={editor === 'leverage'}
              icon={(glyph) => <Icon3D name="leverage" size={glyph.size} />}
              onToggle={() => { setProtectionOpen(false); Keyboard.dismiss(); editing.toggle(); }}
              title="Leverage"
              value={`${draft.leverage}×`}
            >
              <LeverageEditor
                collateral={collateral}
                marginMode={marginMode}
                max={props.market.maxLeverage}
                onChange={editing.changeLeverage}
                tone={tone}
                value={draft.leverage}
              />
            </OptionCard>
            <OptionCard
              accessibilityHint={draft.protection.takeProfit || draft.protection.stopLoss
                ? 'Edit your take-profit and stop-loss prices' : 'Set take-profit and stop-loss prices'}
              expanded={protectionOpen}
              icon={({ size }) => <Icon3D name="bullseye" size={size} />}
              onToggle={() => {
                editing.close();
                if (protectionOpen) Keyboard.dismiss();
                setProtectionOpen(!protectionOpen);
              }}
              title="TP & SL"
              // Once set, the row offers to edit them: `Edit`, in the link ink.
              value={draft.protection.takeProfit || draft.protection.stopLoss ? <EditValue /> : undefined}
              valueLabel="Edit"
            >
              <ProtectionEditor
                basis={{
                  collateral,
                  leverage: draft.leverage,
                  mark: props.snapshot.price,
                  side: props.side,
                  tickSize: props.market.tickSize,
                }}
                onChange={(prices) => { reset(); ticket.setProtection(prices); }}
                prices={draft.protection}
              />
            </OptionCard>
          </MorphView>

          {/* Every section here stays mounted and folds, rather than being added and removed: a section that
              mounted or unmounted would hold still while the cards above sprang past it, and sit across them.
              Folded on the same spring, each is always exactly the room its neighbours are giving up. */}
          <MorphView style={[styles.bottom, editor === 'leverage' && styles.fit]}>
            {/* One line: the size the amount and leverage come to, at the live mark. The order rounds it
                down to the market's lot, so the size placed is never above this. */}
            <Collapsible collapsed={editor !== null} spaceAfter={spacing.sm}>
              <View style={styles.figures}>
                <TicketFigure
                  label={position === undefined ? 'Position size' : 'Order size'}
                  screenReaderLabel={position === undefined ? 'Position size' : 'Order size'}
                  value={quote !== null ? `${quote.amount} ${props.market.baseAsset} at ${markText}`
                    : size === '--' ? '—' : markFresh ? `${size} at ${markText}` : size}
                  wrap
                />
                {quote !== null ? <TicketOrderQuote plan={quote} />
                  : quotePending && quoteError !== null ? (
                    <Text accessibilityLiveRegion="polite" style={styles.quoteNotice}>{quoteError}</Text>
                  ) : null}
              </View>
              {quote === null ? null : <TicketOrderNotices asset={props.market.baseAsset} plan={quote} />}
              {oneTap != null && !oneTap.canRevoke && (oneTap.managing ||
                (!busy && quote !== null && supportsPhoenixOneTap(quote) && parseAmount(portfolio.balance, 6).baseUnits > 0n)) ? (
                <ChunkyButton
                  label="Turn on one-tap trading"
                  loading={oneTap.managing}
                  onPress={() => void manageOneTap(true)}
                  size="compact"
                  variant="neutral"
                />
              ) : null}
            </Collapsible>
            <Collapsible collapsed={cannotFund || editor !== null || protectionOpen} spaceAfter={spacing.sm}>
              <PercentPresets onSelect={pickPreset} selected={draft.preset} tone={tone} />
            </Collapsible>
            {/* The keypad folds away while the leverage editor is open. */}
            <Collapsible collapsed={cannotFund || editor === 'leverage' || protectionOpen} grow spaceAfter={spacing.xs}>
              <AmountKeypad onClear={editing.clearKey} onKey={editing.pressKey} />
            </Collapsible>
            {/* Keyed by mode, so switching swaps one action for the other in the same place, the new one
                fading up over where the old one was. */}
            <MorphView fadeIn key={editor === null ? 'place' : 'done'}>
              {editor === null && !protectionOpen ? (
                <TicketPrimaryAction
                  block={block}
                  quoteLoading={quoteLoading}
                  cannotFund={cannotFund}
                  needsActivation={!portfolio.initialized}
                  onPlace={place}
                  onRequestFunding={props.onRequestFunding}
                  phase={phase}
                  recoveryPending={account.recovery.pending || oneTap?.managing === true}
                  side={props.side}
                />
              ) : (
                <ChunkyButton accessibilityHint="Closes the open option" label="Done" onPress={() => {
                  Keyboard.dismiss(); editing.close(); setProtectionOpen(false);
                }} variant="orange" />
              )}
            </MorphView>
          </MorphView>
        </Animated.View>
      </LayoutAnimationConfig>

      {/* The receipt clears independently of the draft, which resets on submission. */}
      <OrderPlacedCard
        baseAsset={props.market.baseAsset}
        onDismissed={flow.dismissPlaced}
        placed={placed}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flexGrow: 1 },
  // The options at their own height and everything left over to the keypad's group — or, with leverage
  // open and the keypad folded away, to the space under the cards, above the action. The open card stays
  // exactly as tall as its editor rather than stretching into that space.
  //
  // Spare height goes to whatever is typing or being edited, never to an empty band between groups. With
  // the keypad at its floor the whole ticket still just fits the body a 6.1-inch iPhone gives the card; on
  // anything shorter the card scrolls, and on anything taller the keys or the open card get the difference.
  //
  // That fit is a fixed budget. The room under the figures is paid for here and under the keypad, each of
  // which sits beside something that already holds its own space: the figures' rows and the keys' rows both
  // carry their own leading.
  form: { flexGrow: 1, gap: spacing.xs },
  top: { gap: spacing.xs },
  grow: { flexGrow: 1 },
  // No `gap`: every section above the action can fold, and a folded section would still claim its gap.
  // Each carries its own spacing inside its fold instead. `flex-end`, for the forms with no keypad — leverage
  // open, or a deposit that cannot be paid — so the action still sits at the bottom.
  bottom: { flexGrow: 1, justifyContent: 'flex-end' },
  fit: { flexGrow: 0 },
  // 8 between the figure rows, so the column breathes and its notes stand clear of it.
  figures: { gap: spacing.xs, paddingTop: spacing.xs, paddingHorizontal: spacing.xs },
  quoteNotice: { ...typography.bodyCompact, color: light.textSecondary },
  editLabel: { ...typography.chipLabel, color: light.link },
});

/** The TP/SL row's value once something is set: `Edit`, in the link ink. */
function EditValue() {
  return <Text maxFontSizeMultiplier={textCap(OPTION_TEXT_SCALE)} style={styles.editLabel}>Edit</Text>;
}
