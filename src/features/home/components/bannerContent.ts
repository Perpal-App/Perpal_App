import type { Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { countdownText } from '@/features/home/components/eventsMath';
import type { MarketBriefing } from '@/integrations/market-data/marketBriefing';

export type BannerAction = 'soon' | 'events' | 'news' | 'perps-arena';

/** One card in Home's Highlights carousel. */
export type HomeBanner = {
  readonly id: string;
  readonly tone: 'violet' | 'blue' | 'peach';
  /** The lesson's 3D object at the card's right, in a hue that stands off the card's. */
  readonly icon: Icon3DName;
  /** The eyebrow over the title: `Lesson 1`. */
  readonly chip: string;
  /** Where it stands, on its own dark tag beside the eyebrow: `Soon`. */
  readonly status: string;
  /**
   * Short enough for one line beside the lesson's object on a 375pt phone (about 14 characters), so every
   * banner has the same shape: one-line headline, two-line description.
   */
  readonly title: string;
  /** Two lines at most beside the object. */
  readonly body: string;
  readonly action: BannerAction;
};

/**
 * The Arena and upcoming lessons, in order. Lessons are placeholders until the lesson store exists. They say
 * `Soon`, and tapping one says so. Replace them from that store when it lands.
 */
export const HOME_BANNERS: readonly HomeBanner[] = [
  {
    id: 'perps-arena',
    tone: 'blue',
    icon: 'crown',
    chip: '1v1',
    status: '30s',
    action: 'perps-arena',
    title: 'Perps Arena',
    body: 'Trade with $1,000 in paper funds.',
  },
  {
    id: 'lesson-perps',
    tone: 'violet',
    icon: 'perp',
    chip: 'Lesson 1',
    status: 'Soon',
    action: 'soon',
    title: 'What is a perp?',
    body: 'Trade price moves without owning the coin.',
  },
  {
    id: 'lesson-leverage',
    tone: 'blue',
    icon: 'leverage',
    chip: 'Lesson 2',
    status: 'Soon',
    action: 'soon',
    title: 'Leverage 101',
    body: 'How 5× multiplies gains and losses.',
  },
  {
    id: 'lesson-protect',
    tone: 'peach',
    icon: 'bullseye',
    chip: 'Lesson 3',
    status: 'Soon',
    action: 'soon',
    title: 'Set TP & SL',
    body: 'Lock in profit and cap your loss.',
  },
];

/** Stories a token must lead to count as a topic, and how many topics get a banner. */
const TOPIC_MIN_STORIES = 2;
const TOPICS = 2;

/**
 * Banners from the live briefing, after the lessons: the next high-impact U.S. release (its date as the
 * headline, its name under it, counted down on the dark tag), then the tokens the news is about most, each
 * with how many stories name it and its latest headline. Shaped like the lessons so every banner reads the
 * same: two tags, a one-line headline, two lines under it. Nothing from a feed that has none of these.
 */
export function liveBanners(data: MarketBriefing | null, nowMs: number): readonly HomeBanner[] {
  if (data === null) return [];
  const banners: HomeBanner[] = [];
  const next = data.events.filter((event) => event.scheduledAtMs >= nowMs)
    .sort((a, b) => a.scheduledAtMs - b.scheduledAtMs)[0];
  if (next !== undefined) {
    banners.push({
      id: `event:${next.scheduledAtMs}:${next.event}`,
      // Violet, so the sky calendar stands off the face.
      tone: 'violet',
      icon: 'calendar',
      chip: 'Up next',
      status: countdownText(next.scheduledAtMs, nowMs),
      title: EVENT_DAY.format(next.scheduledAtMs),
      body: next.event,
      action: 'events',
    });
  }
  // The tokens named across the stories, most named first; each one's newest story is its headline.
  const topics = new Map<string, { count: number; headline: string; latestMs: number }>();
  for (const article of data.news) {
    for (const token of new Set(article.relatedTokens.map(({ symbol }) => symbol))) {
      const topic = topics.get(token);
      if (topic === undefined) topics.set(token, { count: 1, headline: article.headline, latestMs: article.publishedAtMs });
      else {
        topic.count += 1;
        if (article.publishedAtMs > topic.latestMs) {
          topic.headline = article.headline;
          topic.latestMs = article.publishedAtMs;
        }
      }
    }
  }
  [...topics.entries()]
    .filter(([, topic]) => topic.count >= TOPIC_MIN_STORIES)
    .sort((a, b) => b[1].count - a[1].count || b[1].latestMs - a[1].latestMs)
    .slice(0, TOPICS)
    .forEach(([symbol, topic], index) => {
      banners.push({
        id: `topic:${symbol}`,
        // Blue and violet, so the orange flame stands off the face (never on peach).
        tone: index === 0 ? 'blue' : 'violet',
        icon: 'fire',
        chip: 'Trending',
        status: `${topic.count} stories`,
        title: `${symbol} in focus`,
        body: topic.headline,
        action: 'news',
      });
    });
  return banners;
}

const EVENT_DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
