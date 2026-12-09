import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * Whether the app is in the foreground and has drawn a frame since it came back.
 *
 * A sign-in in a browser tab (Google, X) or a wallet app finishes while Perpal is still behind it: the
 * session resolves on the resume, during the system's own return animation. Anything started then runs
 * under that animation, while the first frames after resume are busy re-laying out the window, and reads
 * as a stutter. This turns true one frame after the app is `active` again, so an animation gated on it
 * starts on a settled screen. It turns false at once when the app leaves the foreground.
 */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    let frame: number | null = null;
    const subscription = AppState.addEventListener('change', (state) => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      if (state !== 'active') {
        setActive(false);
        return;
      }
      frame = requestAnimationFrame(() => {
        frame = null;
        setActive(true);
      });
    });
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      subscription.remove();
    };
  }, []);
  return active;
}
