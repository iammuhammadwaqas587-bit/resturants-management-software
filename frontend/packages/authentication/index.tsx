import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  ApiClientError,
  apiRequest,
  getApiAccessToken,
  SERVER_URL_CHANGED_EVENT,
  setApiAccessToken,
} from '@frontend/packages/api-client/index';
import type { InstallationInfo, Restaurant, SetupWizardStatus, StaffUser } from '@frontend/packages/types/index';

interface AuthSessionState {
  user: StaffUser | null;
  restaurant: Restaurant | null;
  installation: InstallationInfo | null;
  setupStatus: SetupWizardStatus | null;
  connectionError: string | null;
  isLoading: boolean;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  loginWithPin: (pin: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  completeWizardSession: (token: string, user: StaffUser, restaurant: Restaurant, installation: InstallationInfo) => void;
}

const AuthContext = createContext<AuthSessionState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [restaurant, setRestaurant] = useState<Restaurant | null>(null);
  const [installation, setInstallation] = useState<InstallationInfo | null>(null);
  const [setupStatus, setSetupStatus] = useState<SetupWizardStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const refreshSession = useCallback(async () => {
    setIsLoading(true);
    setConnectionError(null);
    try {
      const status = await apiRequest<SetupWizardStatus>('/api/v1/auth/setup-wizard/status');
      setSetupStatus(status);

      if (getApiAccessToken()) {
        try {
          const me = await apiRequest<{
            user: StaffUser;
            restaurant: Restaurant;
            installation: InstallationInfo;
          }>('/api/v1/auth/me');
          setUser(me.user);
          setRestaurant(me.restaurant);
          setInstallation(me.installation);
        } catch (authErr) {
          if (authErr instanceof ApiClientError) {
            setApiAccessToken(null);
            setUser(null);
          } else {
            throw authErr;
          }
        }
      } else {
        setUser(null);
      }
    } catch (err) {
      setApiAccessToken(null);
      setUser(null);
      if (err instanceof ApiClientError) {
        setConnectionError(err.message);
      } else {
        setConnectionError(err instanceof Error ? err.message : 'Unable to reach local restaurant server.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
    const handleServerChange = () => {
      setApiAccessToken(null);
      setUser(null);
      setSetupStatus(null);
      void refreshSession();
    };
    window.addEventListener(SERVER_URL_CHANGED_EVENT, handleServerChange);
    return () => window.removeEventListener(SERVER_URL_CHANGED_EVENT, handleServerChange);
  }, [refreshSession]);

  const loginWithPassword = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{
      token: string;
      user: StaffUser;
      restaurant: Restaurant;
      installation: InstallationInfo;
    }>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password, device_name: 'admin-console' }),
    });
    setApiAccessToken(res.token);
    setUser(res.user);
    setRestaurant(res.restaurant);
    setInstallation(res.installation);
  }, []);

  const loginWithPin = useCallback(async (pin: string) => {
    const res = await apiRequest<{
      token: string;
      user: StaffUser;
      restaurant: Restaurant;
      installation: InstallationInfo;
    }>('/api/v1/auth/pin-login', {
      method: 'POST',
      body: JSON.stringify({ pin, device_name: 'admin-pin-pad' }),
    });
    setApiAccessToken(res.token);
    setUser(res.user);
    setRestaurant(res.restaurant);
    setInstallation(res.installation);
  }, []);

  const logout = useCallback(async () => {
    try {
      if (getApiAccessToken()) {
        await apiRequest('/api/v1/auth/logout', { method: 'POST' });
      }
    } finally {
      setApiAccessToken(null);
      setUser(null);
    }
  }, []);

  const completeWizardSession = useCallback(
    (token: string, newUser: StaffUser, newRestaurant: Restaurant, newInstallation: InstallationInfo) => {
      setApiAccessToken(token);
      setUser(newUser);
      setRestaurant(newRestaurant);
      setInstallation(newInstallation);
      setSetupStatus({
        setup_completed: true,
        installation_uuid: newInstallation.installation_uuid,
        app_version: newInstallation.app_version,
      });
    },
    []
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        restaurant,
        installation,
        setupStatus,
        connectionError,
        isLoading,
        loginWithPassword,
        loginWithPin,
        logout,
        refreshSession,
        completeWizardSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthSessionState {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export function useCan(permission: string): boolean {
  const { user } = useAuth();
  if (!user) return false;
  if (user.is_owner) return true;
  return Boolean(user.permissions?.includes(permission));
}
