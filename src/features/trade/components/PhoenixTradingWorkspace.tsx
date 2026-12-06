import { StyleSheet, View } from 'react-native';

import { FadeInView } from '@/components/motion/FadeInView';
import type { AppConfig } from '@/config/appConfig';
import { PhoenixMarketOverview } from '@/features/trade/components/PhoenixMarketOverview';
import { PhoenixDepthPanel } from '@/features/trade/components/PhoenixDepthPanel';
import { PhoenixTradeAccountPanel } from '@/features/trade/components/PhoenixTradeAccountPanel';
import { MarketChartSection } from '@/features/trade/components/chart/MarketChartSection';
import { usePhoenixPositionClose } from '@/features/trade/hooks/usePhoenixPositionClose';
import type { PhoenixMarket, PhoenixMarketSnapshot } from '@/integrations/perps/phoenix/phoenixMarketData';
import { spacing } from '@/theme/tokens';

/**
 * A market's chart, headline figures, account and order book in one column.
 *
 * It was two columns behind a `Trade | Chart` tab pair, and both of those are gone.
 *
 * The columns were a 50/50 split of the order ticket against the order book, nominally responsive but
 * not actually: the breakpoint was `width >= 340`, which every phone the app supports satisfies, so the
 * split was permanent and each half got about 150pt on a 360pt screen. A numeric form and a price
 * ladder are the two things on this screen that least want half a phone — the ticket's fields were
 * narrower than the numbers in them, and the book ran at nine levels with its size column dropped.
 *
 * The tabs were worse, because the chart was the thing they hid. A market screen's subject is its
 * price, and the chart opened on the second tab while the first showed a form. It is now the first
 * thing on the screen and always mounted, so no interaction is needed to see the market.
 *
 * Order entry moved into a sheet raised by the Buy and Sell buttons, which the screen pins below this
 * workspace rather than placing in it — same card, grabber and drag as the deposit and withdraw flows.
 * That is what let both columns go: the ticket no longer needs page width, so the book gets all of it
 * and runs at its full twelve levels below the account.
 *
 * The buttons deliberately are not mounted here. They belong to the screen, not to the scrolling
 * content, so they stay reachable at any scroll position — see `MarketDetailScreen`'s footer.
 *
 * What did not move: the order lifecycle. The buttons only choose a side and open the ticket. Every
 * order still passes through the same prepare, the same review page with its projected risk as the
 * explicit confirmation, and the same re-verification immediately before signing. Closing a position
 * from the account panel below, or from the × on its line in the chart, prices a reduce-only market order
 * the same way, and signs it only if the plan closes exactly the side and size that were shown.
 */
export function PhoenixTradingWorkspace(props: {
  readonly config: AppConfig;
  readonly market: PhoenixMarket;
  readonly snapshot: PhoenixMarketSnapshot | null;
}) {
  const apiOrigin = props.config.perps.phoenixApiOrigin;
  const assetOrigin = props.config.perps.phoenixAssetOrigin;
  const wsOrigin = props.config.perps.phoenixWsOrigin;
  // One closer for the account panel's position cards.
  const closer = usePhoenixPositionClose({ apiOrigin, assetOrigin });

  return (
    <View style={styles.workspace}>
      <MarketChartSection
        apiOrigin={apiOrigin}
        key={props.market.venueRef}
        market={props.market}
        snapshot={props.snapshot}
      />
      <PhoenixMarketOverview
        apiOrigin={apiOrigin}
        fundingSchedule={props.market.fundingSchedule}
        snapshot={props.snapshot}
        symbol={props.market.venueRef}
        wsOrigin={wsOrigin}
      />

      <PhoenixTradeAccountPanel
        apiOrigin={apiOrigin}
        assetOrigin={assetOrigin}
        closer={closer}
        wsOrigin={wsOrigin}
      />

      <FadeInView>
        <PhoenixDepthPanel
          apiOrigin={apiOrigin}
          symbol={props.market.venueRef}
          tickSize={props.market.tickSize}
          wsOrigin={wsOrigin}
        />
      </FadeInView>
    </View>
  );
}

const styles = StyleSheet.create({
  workspace: { width: '100%', minWidth: 0, gap: spacing.sm },
});
