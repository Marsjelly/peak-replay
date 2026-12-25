/**
 * Acquires a Screen Wake Lock (iOS Safari 16.4+, Chrome, Edge, Android) so the phone
 * stays awake during long 3D video export without auto-locking the screen.
 * Automatically re-acquires if the browser returns to the foreground before release().
 */
export function acquireScreenWakeLock(): { release: () => Promise<void> } {
  let released = false;
  let sentinel: WakeLockSentinel | null = null;

  const requestLock = async () => {
    if (released) return;
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator) || !navigator.wakeLock) {
      return;
    }
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
      });
    } catch {
      // Gracefully ignore (e.g., Low Power Mode, unsupported browser, or background tab)
      sentinel = null;
    }
  };

  const handleVisibilityChange = () => {
    if (!released && document.visibilityState === 'visible' && !sentinel) {
      void requestLock();
    }
  };

  // Trigger immediately inside the user click gesture
  void requestLock();
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    release: async () => {
      if (released) return;
      released = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (sentinel) {
        try {
          await sentinel.release();
        } catch {
          // Ignore release errors
        }
        sentinel = null;
      }
    },
  };
}
