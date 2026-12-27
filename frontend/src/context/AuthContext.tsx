import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import {
  onAuthStateChanged,
  onIdTokenChanged,
  type User as FirebaseUser,
} from 'firebase/auth';

import { User } from '../types/models';
import {
  fetchCurrentUser,
  loginUser,
  registerUser,
  resendVerification as resendLegacyVerification,
  requestPasswordReset as requestLegacyPasswordReset,
  verifyEmail as verifyLegacyEmail,
} from '../services/auth.service';
import {
  AuthenticationError,
  getFirebaseIdToken,
  logoutFirebase,
  registerWithFirebase,
  requestFirebasePasswordReset,
  resendVerificationEmail,
  registerGoogleProfileWithFirebase,
  signInWithFirebase,
  signInWithGoogleFirebase,
  syncEmailVerification,
} from '../services/firebase-auth.service';
import { auth, authProvider, type AuthProvider } from '../services/firebase';
import { api } from '../services/api';
import { isMfaRequired } from '../services/mfa.service';
import { registerPushNotifications, unregisterPushNotifications } from '../services/push-notification.service';

interface PendingGoogleRegistration {
  email: string;
  displayName: string;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  authProvider: AuthProvider;
  /** Firebase's view of email verification; Mongo remains the access gate. */
  isEmailVerified: boolean;
  /** True while a signed-in account still has to pass its second step. */
  mfaRequired: boolean;
  completeMfa: () => Promise<void>;
  pendingGoogleRegistration: PendingGoogleRegistration | null;
  signInWithGoogle: () => Promise<boolean>;
  completeGoogleRegistration: (
    username: string,
    displayName: string
  ) => Promise<void>;
  cancelGoogleRegistration: () => Promise<void>;
  login: (emailOrUsername: string, password: string) => Promise<void>;
  verifyEmail: (email?: string, code?: string) => Promise<void>;
  resendVerification: (email?: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  register: (
    username: string,
    email: string,
    password: string,
    displayName: string
  ) => Promise<void>;
  refreshUser: () => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function isDefinitiveAuthFailure(error: unknown): boolean {
  return (
    axios.isAxiosError(error) &&
    (error.response?.status === 401 || error.response?.status === 403)
  );
}

function isProfileNotFound(error: unknown): boolean {
  return (
    axios.isAxiosError(error) && error.response?.status === 404
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isEmailVerified, setIsEmailVerified] = useState(false);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [pendingGoogleRegistration, setPendingGoogleRegistration] =
    useState<PendingGoogleRegistration | null>(null);
  const pendingRegistration = useRef(false);
  const isMounted = useRef(true);
  const currentUserRef = useRef<User | null>(null);
  const pushRegistrationToken = useRef<string | null>(null);

  const applyUser = useCallback((nextUser: User | null) => {
    currentUserRef.current = nextUser;
    setUser(nextUser);
  }, []);

  const cacheProfile = (uid: string | undefined, profile: User) => {
    if (uid) void AsyncStorage.setItem(`cachedProfile:${uid}`, JSON.stringify(profile)).catch(() => undefined);
  };

  const applyFirebaseUser = useCallback((firebaseUser: FirebaseUser | null) => {
    setIsEmailVerified(Boolean(firebaseUser?.emailVerified));
  }, []);

  useEffect(() => {
    isMounted.current = true;

    if (authProvider !== 'firebase' || !auth) {
      restoreLegacySession();
      return () => {
        isMounted.current = false;
      };
    }

    let active = true;

    // Any request answered with "second step required" sends the student to the
    // verification screen instead of failing quietly.
    const mfaInterceptor = api.interceptors.response.use(undefined, (error) => {
      if (active && isMfaRequired(error)) {
        setMfaRequired(true);
        applyUser(null);
      }
      return Promise.reject(error);
    });

    async function loadProfile(firebaseUser: FirebaseUser) {
      const cacheKey = `cachedProfile:${firebaseUser.uid}`;
      if (!currentUserRef.current) {
        try {
          const raw = await AsyncStorage.getItem(cacheKey);
          const cached = raw ? JSON.parse(raw) : null;
          if (active && cached && !currentUserRef.current) {
            applyUser(cached);
            setIsEmailVerified(Boolean(firebaseUser.emailVerified || cached.isVerified));
            setIsLoading(false);
          }
        } catch {
          // No usable cached profile; fall through to the network fetch.
        }
      }

      try {
        const profile = await fetchCurrentUser();

        if (!active) return;

        applyUser(profile);
        void AsyncStorage.setItem(cacheKey, JSON.stringify(profile)).catch(() => undefined);
        setIsEmailVerified(
          Boolean(firebaseUser.emailVerified || profile.isVerified)
        );
      } catch (error) {
        if (!active) return;

        if (isMfaRequired(error)) {
          // Signed in, but the second step is still outstanding.
          applyUser(null);
          setMfaRequired(true);
          return;
        }

        if (isProfileNotFound(error)) {
          // A profile is created right after Firebase signup. Ignore the
          // expected 404 while registration is still in flight, and never
          // clobber a profile that has already been applied.
          if (!pendingRegistration.current && !currentUserRef.current) {
            await logoutFirebase().catch(() => undefined);
            applyUser(null);
          }
          return;
        }

        if (isDefinitiveAuthFailure(error)) {
          await logoutFirebase().catch(() => undefined);
          applyUser(null);
          return;
        }

        // Network/offline failure: keep any cached profile rather than
        // signing the user out.
        console.warn('[Auth] Could not load the profile; keeping cached state.');
      } finally {
        if (active) setIsLoading(false);
      }
    }

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      if (!active) return;

      applyFirebaseUser(firebaseUser);

      if (!firebaseUser) {
        pendingRegistration.current = false;
        setPendingGoogleRegistration(null);
        setMfaRequired(false);
        applyUser(null);
        setToken(null);
        setIsLoading(false);
        return;
      }

      void loadProfile(firebaseUser);
    });

    const unsubscribeToken = onIdTokenChanged(auth, async (firebaseUser) => {
      if (!active) return;

      applyFirebaseUser(firebaseUser);

      if (!firebaseUser) {
        setToken(null);
        return;
      }

      try {
        const freshToken = await firebaseUser.getIdToken();
        if (active) setToken(freshToken);
      } catch {
        if (active) setToken(null);
      }
    });

    return () => {
      active = false;
      isMounted.current = false;
      unsubscribeAuth();
      unsubscribeToken();
      api.interceptors.response.eject(mfaInterceptor);
    };
  }, [applyFirebaseUser]);

  // Register this authenticated device for push notifications.
  useEffect(() => {
    if (isLoading || !user || !token) return;
    if (pushRegistrationToken.current === token) return;

    pushRegistrationToken.current = token;

    void registerPushNotifications().then((registered) => {
      if (!registered && pushRegistrationToken.current === token) {
        pushRegistrationToken.current = null;
      }
    });
  }, [user, token, isLoading]);

  async function restoreLegacySession() {
    try {
      const storedToken = await AsyncStorage.getItem('authToken');
      if (!storedToken) {
        setIsLoading(false);
        return;
      }

      setToken(storedToken);
      const currentUser = await fetchCurrentUser();
      applyUser(currentUser);
    } catch (error) {
      const definitiveAuthFailure = isDefinitiveAuthFailure(error);
      console.warn('[Auth] Session restore failed');
      if (definitiveAuthFailure) {
        await AsyncStorage.removeItem('authToken');
        setToken(null);
      }
      applyUser(null);
    } finally {
      if (isMounted.current) setIsLoading(false);
    }
  }

  async function login(emailOrUsername: string, password: string) {
    if (authProvider === 'firebase') {
      const { firebaseUser } = await signInWithFirebase(
        emailOrUsername,
        password
      );

      let profile: User;

      try {
        profile = await fetchCurrentUser();
      } catch (error) {
        if (isProfileNotFound(error)) {
          await logoutFirebase().catch(() => undefined);
          throw new AuthenticationError(
            'No Students’ Centre profile is linked to this account. Please register or contact support.',
            'PROFILE_NOT_FOUND',
            404
          );
        }
        if (isMfaRequired(error)) {
          setMfaRequired(true);
          setToken(await getFirebaseIdToken());
          return;
        }
        throw error;
      }

      applyUser(profile);
      setIsEmailVerified(
        Boolean(firebaseUser.emailVerified || profile.isVerified)
      );
      setToken(await getFirebaseIdToken());
      return;
    }

    const { token: newToken, user: loggedInUser } = await loginUser(
      emailOrUsername,
      password
    );
    await saveLegacySession(newToken, loggedInUser);
  }

  /**
   * Returns true when Google authentication succeeded but the user still
   * needs to choose a Student Centre username.
   */
  async function signInWithGoogle(): Promise<boolean> {
    if (authProvider !== 'firebase') {
      throw new AuthenticationError(
        'Google sign-in is not available in the current authentication mode.',
        'GOOGLE_SIGN_IN_UNAVAILABLE'
      );
    }

    // Prevent the Firebase observer from signing out a brand-new Google user
    // when /auth/me correctly reports that no Student Centre profile exists.
    pendingRegistration.current = true;

    try {
      const firebaseUser = await signInWithGoogleFirebase();

      if (!firebaseUser) {
        pendingRegistration.current = false;
        return false;
      }

      if (!firebaseUser.email) {
        await logoutFirebase().catch(() => undefined);
        throw new AuthenticationError(
          'Google did not provide an email address for this account.',
          'EMAIL_REQUIRED'
        );
      }

      try {
        const profile = await fetchCurrentUser();

        pendingRegistration.current = false;
        setPendingGoogleRegistration(null);
        applyUser(profile);
        setIsEmailVerified(
          Boolean(firebaseUser.emailVerified || profile.isVerified)
        );
        setToken(await getFirebaseIdToken());
        return false;
      } catch (error) {
        if (isMfaRequired(error)) {
          pendingRegistration.current = false;
          setMfaRequired(true);
          setToken(await getFirebaseIdToken());
          return false;
        }

        if (!isProfileNotFound(error)) {
          throw error;
        }

        // Another observer request may already have loaded this profile.
        if (currentUserRef.current) {
          pendingRegistration.current = false;
          return false;
        }

        const email = firebaseUser.email.trim().toLowerCase();
        const suggestedName =
          firebaseUser.displayName?.trim() || email.split('@')[0];

        setPendingGoogleRegistration({
          email,
          displayName: suggestedName.slice(0, 50),
        });
        applyUser(null);
        setIsEmailVerified(Boolean(firebaseUser.emailVerified));
        setToken(await getFirebaseIdToken());

        // Keep pendingRegistration true until profile creation or cancellation.
        return true;
      }
    } catch (error) {
      pendingRegistration.current = false;
      throw error;
    }
  }

  async function completeGoogleRegistration(
    username: string,
    displayName: string
  ): Promise<void> {
    if (!pendingGoogleRegistration) {
      throw new AuthenticationError(
        'Start Google sign-in before completing registration.',
        'GOOGLE_REGISTRATION_NOT_STARTED'
      );
    }

    // Keep the Firebase observer from treating a failed/retried profile
    // creation as a reason to sign the new Google user out.
    pendingRegistration.current = true;

    const profile = await registerGoogleProfileWithFirebase(
      username.trim(),
      displayName.trim()
    );

    if (!isMounted.current) return;

    pendingRegistration.current = false;
    setPendingGoogleRegistration(null);
    applyUser(profile);
    setIsEmailVerified(
      Boolean(auth?.currentUser?.emailVerified || profile.isVerified)
    );
    setToken(await getFirebaseIdToken());
  }

  async function cancelGoogleRegistration(): Promise<void> {
    pendingRegistration.current = false;
    setPendingGoogleRegistration(null);

    try {
      await logoutFirebase();
    } finally {
      applyUser(null);
      setToken(null);
      setIsEmailVerified(false);
    }
  }

  async function verifyEmail(email?: string, code?: string) {
    if (authProvider === 'firebase') {
      const profile = await syncEmailVerification();
      cacheProfile(auth?.currentUser?.uid, profile);
      applyUser(profile);
      setIsEmailVerified(true);
      setToken(await getFirebaseIdToken(true));
      return;
    }

    if (!email || !code) {
      throw new AuthenticationError(
        'Enter the six-digit code from your email.',
        'VERIFICATION_CODE_REQUIRED',
        400
      );
    }

    const { token: newToken, user: verifiedUser } = await verifyLegacyEmail(
      email,
      code
    );
    await saveLegacySession(newToken, verifiedUser);
  }

  async function resendVerification(email?: string) {
    if (authProvider === 'firebase') {
      await resendVerificationEmail();
      return;
    }

    if (!email) return;
    await resendLegacyVerification(email);
  }

  async function requestPasswordReset(email: string) {
    if (authProvider === 'firebase') {
      await requestFirebasePasswordReset(email);
      return;
    }

    await requestLegacyPasswordReset(email);
  }

  async function register(
    username: string,
    email: string,
    password: string,
    displayName: string
  ) {
    if (authProvider === 'firebase') {
      pendingRegistration.current = true;

      try {
        const profile = await registerWithFirebase(
          username,
          email,
          password,
          displayName
        );

        if (isMounted.current) {
          applyUser(profile);
          setIsEmailVerified(false);
          setToken(await getFirebaseIdToken());
        }
      } finally {
        pendingRegistration.current = false;
      }
      return;
    }

    await registerUser(username, email, password, displayName);
  }

  async function saveLegacySession(newToken: string, newUser: User) {
    await AsyncStorage.setItem('authToken', newToken);
    setToken(newToken);
    applyUser(newUser);
  }

  /** Called by the verification screen once the second step has passed. */
  async function completeMfa(): Promise<void> {
    const uid = auth?.currentUser?.uid;
    const profile = await fetchCurrentUser();
    applyUser(profile);
    cacheProfile(uid, profile);
    setIsEmailVerified(Boolean(auth?.currentUser?.emailVerified || profile.isVerified));
    setMfaRequired(false);
    setToken(await getFirebaseIdToken());
  }

  async function refreshUser(): Promise<User> {
    const uid = auth?.currentUser?.uid;
    if (authProvider === 'firebase') {
      await getFirebaseIdToken(true);
    }

    const currentUser = await fetchCurrentUser();
    applyUser(currentUser);
    cacheProfile(uid, currentUser);
    return currentUser;
  }

  async function logout() {
    try {
      try {
        await unregisterPushNotifications();
      } catch {
        console.warn('[Auth] Could not unregister this device push token.');
      }

      if (authProvider === 'firebase') {
        await logoutFirebase();
      }
      await AsyncStorage.removeItem('authToken');
    } finally {
      pushRegistrationToken.current = null;
      setMfaRequired(false);
      pendingRegistration.current = false;
      setPendingGoogleRegistration(null);
      setToken(null);
      applyUser(null);
      setIsEmailVerified(false);
    }
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        authProvider,
        isEmailVerified,
        mfaRequired,
        completeMfa,
        pendingGoogleRegistration,
        signInWithGoogle,
        completeGoogleRegistration,
        cancelGoogleRegistration,
        login,
        verifyEmail,
        resendVerification,
        requestPasswordReset,
        register,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
