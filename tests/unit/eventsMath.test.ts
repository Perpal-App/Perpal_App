import {
  EVENT_BADGE_SIZE, EVENT_BADGE_STEP, placeEventBadges,
} from '@/features/home/components/eventsMath';

it.each([262, 300, 326, 364, 446])('keeps simultaneous and nearby releases legible at a %ipt plot width', (width) => {
  const anchors = [0.1, 0.1, 0.32, 0.37, 0.62, 0.62, 0.62, 0.92, 0.92, 0.92]
    .map((share) => width * share);
  const { points, rows } = placeEventBadges(anchors, width);

  expect(rows).toBe(1);
  expect(points).toHaveLength(anchors.length);
  for (const [index, point] of points.entries()) {
    expect(point.x).toBeGreaterThanOrEqual(EVENT_BADGE_SIZE / 2);
    expect(point.x).toBeLessThanOrEqual(width - EVENT_BADGE_SIZE / 2);
    if (index > 0) expect(point.x).toBeGreaterThanOrEqual(points[index - 1]!.x + EVENT_BADGE_STEP);
  }
});

it('adds badge rows if the measured plot cannot fit the full calendar on one row', () => {
  const width = 262;
  const { points, rows } = placeEventBadges(Array.from({ length: 40 }, () => width / 2), width);

  expect(points).toHaveLength(40);
  expect(rows).toBe(4);
  for (const [index, point] of points.entries()) {
    expect(point.x).toBeLessThanOrEqual(width - EVENT_BADGE_SIZE / 2);
    const prior = points[index - 1];
    if (prior?.row === point.row) expect(point.x).toBeGreaterThanOrEqual(prior.x + EVENT_BADGE_STEP);
  }
});
