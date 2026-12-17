import React, { useState } from 'react';
import { getLocalServerBaseUrl, isCapacitorRuntime } from '@frontend/packages/api-client/index';
import { useAuth } from '@frontend/packages/authentication/index';
import { Button, Card, CardContent, CardHeader, CardTitle, Input, Label, PinPad } from '@frontend/packages/ui/index';
import { KeyRound, Lock, Server } from 'lucide-react';
import { LocalServerConfigCard } from './LocalServerConfigCard';

export function LoginScreen() {
  const { loginWithPassword, loginWithPin, setupStatus } = useAuth();
  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showServerConfig, setShowServerConfig] = useState(() => isCapacitorRuntime() && !getLocalServerBaseUrl());
  const configuredUrl = getLocalServerBaseUrl();

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await loginWithPassword(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePinSubmit = async () => {
    setLoading(true);
    setError(null);
    try {
      await loginWithPin(pin);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PIN sign-in failed.');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Smart Restaurant OS
          </h1>
          {setupStatus?.installation_uuid && (
            <p className="text-xs font-mono text-slate-500 tabular-nums">
              Installation {setupStatus.installation_uuid.slice(0, 8)}
            </p>
          )}
        </div>

        <Card>
          <CardHeader className="pb-3">
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'password'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                Email & Password
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setError(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'pin'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Staff PIN Pad
              </button>
            </div>
            <CardTitle className="pt-4">
              {mode === 'password' ? 'Staff Console Sign In' : 'Quick Terminal Unlock'}
            </CardTitle>
          </CardHeader>

          <CardContent className="space-y-4">
            {error && (
              <div role="alert" className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2.5 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {mode === 'password' ? (
              <form onSubmit={handlePasswordSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="login-email">Staff Email</Label>
                  <Input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="login-password">Password</Label>
                  <Input
                    id="login-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <Button type="submit" variant="primary" size="lg" className="w-full" disabled={loading}>
                  {loading ? 'Signing in...' : 'Sign In'}
                </Button>
              </form>
            ) : (
              <PinPad value={pin} onChange={setPin} onSubmit={handlePinSubmit} disabled={loading} />
            )}
          </CardContent>
        </Card>

        <div className="text-center">
          <button
            type="button"
            onClick={() => setShowServerConfig((v) => !v)}
            className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <Server className="h-3.5 w-3.5" />
            <span>
              {configuredUrl ? `Local Server: ${configuredUrl}` : 'Configure Local Server URL'}
            </span>
          </button>
        </div>

        {showServerConfig && (
          <LocalServerConfigCard
            onConnected={() => {
              setShowServerConfig(false);
            }}
          />
        )}
      </div>
    </div>
  );
}
