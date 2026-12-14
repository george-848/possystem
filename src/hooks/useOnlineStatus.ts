import { useEffect, useState } from 'react';

function readNavigatorOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(readNavigatorOnline);

  useEffect(() => {
    const syncFromNavigator = () => {
      setIsOnline(readNavigatorOnline());
    };
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncFromNavigator();
      }
    };

    syncFromNavigator();
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('focus', syncFromNavigator);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('focus', syncFromNavigator);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  return isOnline;
}
