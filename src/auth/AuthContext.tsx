import { onAuthStateChanged, type User } from 'firebase/auth';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { auth } from '../firebase/app';
import { syncDeviceOwner } from './deviceData';

type AuthState = { status: 'loading'; user: null } | { status: 'signedOut'; user: null } | { status: 'signedIn'; user: User };

const AuthCtx = createContext<AuthState>({ status: 'loading', user: null });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading', user: null });
  useEffect(
    () =>
      onAuthStateChanged(auth, (user) => {
        // Before anything renders for this person: drop another person's key and offline data.
        syncDeviceOwner(user?.uid ?? null);
        setState(user ? { status: 'signedIn', user } : { status: 'signedOut', user: null });
      }),
    [],
  );
  return <AuthCtx.Provider value={state}>{children}</AuthCtx.Provider>;
}

export function useAuth(): AuthState {
  return useContext(AuthCtx);
}
