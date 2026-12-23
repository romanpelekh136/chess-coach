import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from './config';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  authFallbackUrl: string | null;
  authError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  ensureSignedIn: () => Promise<User | null>;
  logOut: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const POPUP_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/unauthorized-domain',
]);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [authFallbackUrl, setAuthFallbackUrl] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    const standaloneUrl = new URL(window.location.href);
    if (standaloneUrl.hostname === '127.0.0.1') {
      standaloneUrl.hostname = 'localhost';
      window.location.replace(standaloneUrl.toString());
      return;
    }

    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setLoading(false);
    });
    return () => unsub();
  }, []);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setAuthError(null);
    const standaloneUrl = new URL(window.location.href);
    if (standaloneUrl.hostname === '127.0.0.1') {
      standaloneUrl.hostname = 'localhost';
      window.location.replace(standaloneUrl.toString());
      return null;
    }

    const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
    if (isEmbedded) {
      setAuthFallbackUrl(standaloneUrl.toString());
      setAuthError('Sign-in popup requires a standalone browser tab.');
    }

    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      setAuthFallbackUrl(null);
      setAuthError(null);
      return cred.user;
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (POPUP_FALLBACK_CODES.has(code)) {
        setAuthFallbackUrl(standaloneUrl.toString());
        if (code === 'auth/unauthorized-domain') {
          setAuthError('This domain is still propagating for Google Sign-In. Please retry in a minute or open in browser.');
        } else {
          setAuthError('Pop-up sign-in was blocked or closed. Open in a standalone browser tab to sign in.');
        }
      } else {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
      }
      return null;
    }
  }, []);

  const ensureSignedIn = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) return auth.currentUser;
    return signInWithGoogle();
  }, [signInWithGoogle]);

  const logOut = useCallback(async () => {
    await signOut(auth);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      authFallbackUrl,
      authError,
      signInWithGoogle,
      ensureSignedIn,
      logOut,
      clearAuthError,
    }),
    [user, loading, authFallbackUrl, authError, signInWithGoogle, ensureSignedIn, logOut, clearAuthError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
