import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Smartphone, WifiOff } from 'lucide-react';
import { useLocalConnectionState, useOfflineOutbox } from '@frontend/packages/offline/index';
import { Button } from './index';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        variant="secondary"
        size="sm"
        onClick={() => void install()}
      >
        <Download className="h-3.5 w-3.5" />
        {compact ? 'Install' : 'Install App'}
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button variant="outline" size="sm" onClick={() => setShowIOSGuide(true)}>
          <Smartphone className="h-3.5 w-3.5" />
          {compact ? 'Install' : 'Install on iOS'}
        </Button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl text-left">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Install Smart Restaurant OS
              </h3>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                1. Tap the <strong>Share</strong> icon in the Safari toolbar.
                <br />
                2. Scroll down and tap <strong>Add to Home Screen</strong> to run fullscreen on the local LAN.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-4 w-full"
                onClick={() => setShowIOSGuide(false)}
              >
                Close
              </Button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const { browserOnline, localServerReachable } = useLocalConnectionState();
  const { queuedCount, failedCount, syncing, syncNow } = useOfflineOutbox(true);

  if (browserOnline && localServerReachable && queuedCount === 0 && failedCount === 0) {
    return null;
  }

  const isDisconnected = !browserOnline || !localServerReachable;

  return (
    <div
      role="status"
      className={`fixed bottom-4 left-4 z-50 flex items-center gap-3 rounded-lg border px-3.5 py-2 text-xs font-medium shadow-lg ${
        isDisconnected
          ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/90 dark:text-amber-100'
          : 'border-slate-300 bg-white text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
      }`}
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <div className="space-y-0.5">
        <p>
          {!localServerReachable
            ? 'Local LAN Server Unreachable — IndexedDB cache active'
            : !browserOnline
              ? 'Browser Offline — Using local IndexedDB cache'
              : `${queuedCount} queued offline request(s)`}
        </p>
        {(queuedCount > 0 || failedCount > 0) && (
          <p className="text-[11px] opacity-80 tabular-nums">
            {queuedCount} queued · {failedCount} need attention
          </p>
        )}
      </div>
      {localServerReachable && queuedCount > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={syncing}
          onClick={() => void syncNow()}
        >
          <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing...' : 'Sync Now'}
        </Button>
      )}
    </div>
  );
};
