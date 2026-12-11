import { dismissAppToast, readAppToast, showAppProgressToast, showAppToast } from '@/storage/appToast';

afterEach(() => dismissAppToast());

it('keeps a pending refresh under action feedback until the refresh completes', () => {
  const stopTrade = showAppProgressToast('Opening trade…');
  const stopRefresh = showAppProgressToast('Refreshing market prices…', 'refresh');
  expect(readAppToast()).toMatchObject({ message: 'Opening trade…', pending: true });

  showAppToast({ message: 'Trade opened', outcome: 'success' });
  stopTrade();
  const completed = readAppToast();
  expect(completed?.message).toBe('Trade opened');
  dismissAppToast(completed?.id);
  expect(readAppToast()).toMatchObject({ message: 'Refreshing market prices…', pending: true });

  stopRefresh();
  expect(readAppToast()).toBeNull();
});
