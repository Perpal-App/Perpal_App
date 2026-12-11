import { useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';

/** Landed by now even if the navigator never says so (reduced motion, some Android pushes). */
const FALLBACK_MS = 360;

/**
 * Whether this pushed screen has finished arriving. Heavy work a screen does on mount (a screenful of
 * rows, logos, the keyboard rising) competes with the push's own frames and makes it stutter; a screen
 * holds that work until this turns true, so the push runs on a nearly empty frame and the content lands
 * a beat later. Listens for the native stack's `transitionEnd`, with a short fallback.
 */
export function usePushLanded(): boolean {
  const navigation = useNavigation();
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const fallback = setTimeout(() => setLanded(true), FALLBACK_MS);
    // The native stack's push-landed event; the generic navigation type does not list it.
    const unsubscribe = navigation.addListener('transitionEnd' as 'focus', () => setLanded(true));
    return () => {
      clearTimeout(fallback);
      unsubscribe();
    };
  }, [navigation]);
  return landed;
}
