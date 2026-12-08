import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SolanaMark } from '@/assets/svg/brand/SolanaMark';
import type { Hint } from '@/components/ui/RollingHint';
import { MarketLogo } from '@/features/trade/public';
import { dp } from '@/theme/density';

const MARK = dp(16);

/**
 * What Home's search bar suggests, turning one at a time: popular things to look for, each with its mark
 * where one fits (the coins' own logos from the venue, the app's 3D marks for topics), plain words where
 * none does. Logos appear once the market catalog has them.
 */
export function searchHints(logos: ReadonlyMap<string, string>): readonly Hint[] {
  const logo = (symbol: string) => {
    const url = logos.get(symbol);
    return url === undefined || url === '' ? undefined : <MarketLogo size={MARK} symbol={symbol} url={url} />;
  };
  return [
    { label: 'Trending coins', icon: <Icon3D name="fire" size={MARK} /> },
    { label: 'Bitcoin', icon: logo('BTC') },
    { label: 'Memecoins' },
    { label: 'Solana', icon: <SolanaMark width={MARK} /> },
    { label: 'Market news', icon: <Icon3D name="news" size={MARK} /> },
    { label: 'Ethereum', icon: logo('ETH') },
    { label: 'Fed decision', icon: <Icon3D name="calendar" size={MARK} /> },
    { label: 'Fear & Greed', icon: <Icon3D name="gauge" size={MARK} /> },
  ];
}
