import type { FearGreedClassification } from '@/integrations/market-data/fearGreed';
import { light } from '@/theme/tokens';

/** A band's colours: the bright scale colour, the deep one text sits on or in, and the 3D ball's side. */
export type MoodTone = { readonly base: string; readonly deep: string; readonly shade: string };

/** The provider's five bands, fear to greed, each with its colours (`light.sentiment`). */
export const MOOD_BANDS: readonly {
  readonly name: FearGreedClassification;
  readonly tone: MoodTone;
}[] = [
  { name: 'Extreme Fear', tone: light.sentiment.extremeFear },
  { name: 'Fear', tone: light.sentiment.fear },
  { name: 'Neutral', tone: light.sentiment.neutral },
  { name: 'Greed', tone: light.sentiment.greed },
  { name: 'Extreme Greed', tone: light.sentiment.extremeGreed },
];

/** A band's colours, from the provider's own classification (never from score cut-offs made up here). */
export function bandTone(name: FearGreedClassification): MoodTone {
  return (MOOD_BANDS.find((band) => band.name === name) ?? MOOD_BANDS[2]!).tone;
}

/** `Extreme Fear` → `Extreme fear`: sentence case, as every label in the app. */
export function sentence(name: string): string {
  return name.charAt(0) + name.slice(1).toLowerCase();
}

/** The scale's colour at `t` (0 to 1, fear to greed): the five band colours as even stops, blended. */
export function scaleColour(t: number): string {
  const stops = MOOD_BANDS.map((band) => band.tone.base);
  const at = Math.min(Math.max(t, 0), 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(at));
  return blend(stops[i]!, stops[i + 1]!, at - i);
}

function blend(a: string, b: string, t: number): string {
  const channel = (hex: string, at: number) => parseInt(hex.slice(1 + at * 2, 3 + at * 2), 16);
  const mix = [0, 1, 2].map((at) => Math.round(channel(a, at) * (1 - t) + channel(b, at) * t));
  return `#${mix.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}
