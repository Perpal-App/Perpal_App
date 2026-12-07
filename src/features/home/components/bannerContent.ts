import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';

/** One upcoming lesson, as Home's banner shows it. */
export type HomeBanner = {
  readonly id: string;
  readonly tone: 'violet' | 'blue' | 'peach';
  /** The lesson's 3D object at the card's right, in a hue that stands off the card's. */
  readonly icon: Icon3DName;
  /** The eyebrow over the title: `Lesson 1 · Soon`. */
  readonly chip: string;
  readonly title: string;
  /** One line, short enough for a 320pt phone. */
  readonly body: string;
};

/**
 * Home's banners: the upcoming lessons, in order. Placeholders until the lesson store exists; they say
 * `Soon`, and tapping one says so. Replace them from that store when it lands.
 */
export const HOME_BANNERS: readonly HomeBanner[] = [
  {
    id: 'lesson-perps',
    tone: 'violet',
    icon: 'perp',
    chip: 'Lesson 1 · Soon',
    title: 'What is a perp?',
    body: 'Trade price moves without owning the coin.',
  },
  {
    id: 'lesson-leverage',
    tone: 'blue',
    icon: 'leverage',
    chip: 'Lesson 2 · Soon',
    title: 'Leverage, explained',
    body: 'How 5× multiplies gains and losses.',
  },
  {
    id: 'lesson-protect',
    tone: 'peach',
    icon: 'bullseye',
    chip: 'Lesson 3 · Soon',
    title: 'Protect with TP & SL',
    body: 'Lock in profit and cap your loss.',
  },
];
