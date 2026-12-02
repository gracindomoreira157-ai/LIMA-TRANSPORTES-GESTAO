import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  OperationType,
  SUPERADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  isConfiguredSuperAdminEmail,
} from '../lib/firebase';
import {
  FULL_COMPANY_PERMISSIONS,
  canAccessPlatformConsole,
  computeServerTrialWindow,
  evaluateTenantSubscription,
  isSignupRoutePath,
} from '../lib/rbac';
import { isValidCompanyLogoDataUrl } from '../lib/companyLogo';
import type {
  CompanyInvite,
  Plan,
  PlanId,
  PlatformAdminDoc,
  PlatformInvite,
  Tenant,
  TenantMember,
  UserProfile,
  UserRole,
} from '../types/domain';

export const DEFAULT_PLANS_FALLBACK: Plan[] = [
  {
    id: 'basico',
    name: 'Básico',
    tagline: 'Para transportadoras em estruturação e frotas iniciais',
    priceMonthly: 99.9,
    currency: 'BRL',
    maxVehicles: 5,
    maxFreightsPerMonth: 60,
    features: [
      'Até 5 veículos cadastrados',
      'Até 60 fretes por mês',
      'Orçamentos em PDF e WhatsApp',
      'Cálculo automático de lucro por frete',
      'Controle de receitas, despesas e contas a receber',
    ],
    infinitePayPlanCode: '',
    active: true,
  },
  {
    id: 'profissional',
    name: 'Profissional',
    tagline: 'Para transportadoras em expansão com operação completa',
    priceMonthly: 199.9,
    currency: 'BRL',
    maxVehicles: 999,
    maxFreightsPerMonth: 9999,
    features: [
      'Frota ilimitada de veículos',
      'Fretes e orçamentos ilimitados',
      'Relatórios gerenciais completos de lucro',
      'Gestão de equipe e permissões granulares',
      'Suporte prioritário e integração InfinitePay',
    ],
    infinitePayPlanCode: '',
    active: true,
  },
];

function normalizeUserRole(rawRole: string | undefined, email?: string | null): UserRole {
  if (isConfiguredSuperAdminEmail(email)) {
    return 'SUPER_ADMIN';
  }
  switch (rawRole) {
    case 'PLATFORM_ADMIN':
      return 'PLATFORM_ADMIN';
    case 'COMPANY_ADMIN':
      return 'COMPANY_ADMIN';
    case 'EMPLOYEE':
      return 'EMPLOYEE';
    case 'COMPANY_OWNER':
    case 'subscriber':
    default:
      return 'COMPANY_OWNER';
  }
}

interface AuthContextValue {
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  effectiveRole: UserRole;
  platformAdminDoc: PlatformAdminDoc | null;
  tenant: Tenant | null;
  tenantMember: TenantMember | null;
  plans: Plan[];
  pendingPlatformInvites: PlatformInvite[];
  pendingCompanyInvites: CompanyInvite[];
  authLoading: boolean;
  profileLoading: boolean;
  tenantLoading: boolean;
  invitesLoaded: boolean;
  autoProvisioning: boolean;
  autoProvisionError: string | null;
  retryAutoProvision: () => void;
  needsOnboarding: boolean;
  isSuperAdmin: boolean;
  isPlatformConsoleUser: boolean;
  isSubscriptionBlocked: boolean;
  subscriptionBlockReason: string;
  trialDaysRemaining: number;
  authError: string | null;
  clearAuthError: () => void;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (params: {
    displayName: string;
    email: string;
    password: string;
    phone?: string;
  }) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  completeTenantOnboarding: (params: {
    companyName: string;
    cnpj?: string;
    phone?: string;
    city?: string;
    state?: string;
    planId: PlanId;
  }) => Promise<void>;
  acceptPlatformInvite: (invite: PlatformInvite) => Promise<void>;
  acceptCompanyInvite: (invite: CompanyInvite) => Promise<void>;
  updateAccountProfile: (params: { displayName: string; phone: string }) => Promise<void>;
  updateCompanyProfile: (params: {
    companyName: string;
    cnpj: string;
    phone: string;
    city: string;
    state: string;
    logoDataUrl?: string;
  }) => Promise<void>;
  updateCompanyLogo: (logoDataUrl: string) => Promise<void>;
  changeAccountPassword: (params: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  getIdToken: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider');
  return ctx;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'E-mail ou senha incorretos.';
    case 'auth/email-already-in-use':
      return 'Este e-mail já está cadastrado. Tente fazer login ou recuperar sua senha.';
    case 'auth/weak-password':
      return 'A senha deve ter pelo menos 6 caracteres.';
    case 'auth/invalid-email':
      return 'Informe um endereço de e-mail válido.';
    case 'auth/popup-closed-by-user':
      return 'Login com Google cancelado antes da conclusão.';
    case 'auth/operation-not-allowed':
      return 'O provedor E-mail/Senha ainda não foi ativado no Firebase Console (Authentication > Sign-in method). Use "Entrar com Google" ou ative E-mail/Senha no console.';
    case 'auth/too-many-requests':
      return 'Muitas tentativas seguidas. Aguarde alguns minutos e tente novamente.';
    case 'auth/requires-recent-login':
      return 'Por segurança, faça login novamente antes de alterar sua senha.';
    default:
      return err instanceof Error ? err.message : 'Erro ao autenticar.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [platformAdminDoc, setPlatformAdminDoc] = useState<PlatformAdminDoc | null>(null);
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [tenantMember, setTenantMember] = useState<TenantMember | null>(null);
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS_FALLBACK);
  const [pendingPlatformInvites, setPendingPlatformInvites] = useState<PlatformInvite[]>([]);
  const [pendingCompanyInvites, setPendingCompanyInvites] = useState<CompanyInvite[]>([]);

  const [authLoading, setAuthLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [tenantLoading, setTenantLoading] = useState(false);
  const [invitesLoaded, setInvitesLoaded] = useState(false);
  const [autoProvisioning, setAutoProvisioning] = useState(false);
  const [autoProvisionError, setAutoProvisionError] = useState<string | null>(null);
  const [autoProvisionRetryTick, setAutoProvisionRetryTick] = useState(0);
  const autoProvisionAttemptedUidRef = useRef<string | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [isSuperAdminMarker, setIsSuperAdminMarker] = useState(false);
  const [verificationTick, setVerificationTick] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearAuthError = useCallback(() => setAuthError(null), []);
  const retryAutoProvision = useCallback(() => {
    autoProvisionAttemptedUidRef.current = null;
    setAutoProvisionError(null);
    setAutoProvisionRetryTick((t) => t + 1);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user && user.emailVerified) {
        setProfileLoading(true);
        setInvitesLoaded(false);
      } else {
        setUserProfile(null);
        setPlatformAdminDoc(null);
        setTenant(null);
        setTenantMember(null);
        setPendingPlatformInvites([]);
        setPendingCompanyInvites([]);
        setNeedsOnboarding(false);
        setIsSuperAdminMarker(false);
        setProfileLoading(false);
        setTenantLoading(false);
        setInvitesLoaded(false);
        setAutoProvisioning(false);
        setAutoProvisionError(null);
        autoProvisionAttemptedUidRef.current = null;
      }
      setAuthLoading(false);
    });
    return () => unsub();
  }, []);

  // Bootstrap superadmin or load user profile + platformAdmin + pending invites when verified user signs in
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      return;
    }

    let cancelled = false;
    setProfileLoading(true);

    const activeUser = firebaseUser;
    const userEmail = (activeUser.email || '').trim().toLowerCase();
    const isBootstrapAdmin = isConfiguredSuperAdminEmail(userEmail);
    const unsubs: (() => void)[] = [];

    async function bootstrapSuperAdminIfNeeded() {
      if (!isBootstrapAdmin) return;
      try {
        const superRef = doc(db, 'superadmins', activeUser.uid);
        const superSnap = await getDoc(superRef);
        if (!superSnap.exists()) {
          await setDoc(superRef, {
            uid: activeUser.uid,
            email: userEmail || SUPERADMIN_EMAIL,
            createdAt: serverTimestamp(),
          });
        }

        const userRef = doc(db, 'users', activeUser.uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
          await setDoc(userRef, {
            uid: activeUser.uid,
            email: userEmail || SUPERADMIN_EMAIL,
            displayName: activeUser.displayName || 'Superadministrador',
            phone: '',
            role: 'SUPER_ADMIN',
            tenantId: '',
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if ((userSnap.data() as { role?: string })?.role !== 'SUPER_ADMIN') {
          await updateDoc(userRef, {
            role: 'SUPER_ADMIN',
            updatedAt: serverTimestamp(),
          });
        }

        for (const defaultPlan of DEFAULT_PLANS_FALLBACK) {
          const planRef = doc(db, 'plans', defaultPlan.id);
          const planSnap = await getDoc(planRef);
          if (!planSnap.exists()) {
            await setDoc(planRef, {
              ...defaultPlan,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (error) {
        if (!cancelled) {
          handleFirestoreError(error, OperationType.WRITE, `users/${activeUser.uid}`);
        }
      }
    }

    void (async () => {
      try {
        // Ensure Firestore SDK holds a token with the latest email_verified claim
        const tokenRes = await activeUser.getIdTokenResult();
        if (tokenRes.claims.email_verified !== true) {
          await reload(activeUser);
          if (!activeUser.emailVerified) return;
          await activeUser.getIdToken(true);
        }
      } catch {
        // Proceed with current session token if refresh is offline
      }
      if (cancelled) return;

      void bootstrapSuperAdminIfNeeded();

      const superRef = doc(db, 'superadmins', activeUser.uid);
      unsubs.push(
        onSnapshot(
          superRef,
          (snap) => {
            if (!cancelled) {
              setIsSuperAdminMarker(snap.exists() || isBootstrapAdmin);
            }
          },
          () => {
            if (!cancelled) setIsSuperAdminMarker(isBootstrapAdmin);
          }
        )
      );

      const platformAdminRef = doc(db, 'platformAdmins', activeUser.uid);
      unsubs.push(
        onSnapshot(
          platformAdminRef,
          (snap) => {
            if (!cancelled) {
              setPlatformAdminDoc(snap.exists() ? (snap.data() as PlatformAdminDoc) : null);
            }
          },
          () => {
            if (!cancelled) setPlatformAdminDoc(null);
          }
        )
      );

      const plansQuery = isBootstrapAdmin
        ? collection(db, 'plans')
        : query(collection(db, 'plans'), where('active', '==', true));

      unsubs.push(
        onSnapshot(
          plansQuery,
          (snap) => {
            if (cancelled) return;
            if (!snap.empty) {
              const loaded = snap.docs.map((d) => d.data() as Plan);
              loaded.sort((a, b) => a.priceMonthly - b.priceMonthly);
              setPlans(loaded);
            }
          },
          (error) => {
            if (!cancelled) handleFirestoreError(error, OperationType.LIST, 'plans');
          }
        )
      );

      const userRef = doc(db, 'users', activeUser.uid);
      unsubs.push(
        onSnapshot(
          userRef,
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              const raw = snap.data() as UserProfile & { role: string };
              const normalizedRole = normalizeUserRole(raw.role, raw.email);
              const profile: UserProfile = { ...raw, role: normalizedRole };
              const isConsole =
                normalizedRole === 'SUPER_ADMIN' || normalizedRole === 'PLATFORM_ADMIN';
              if (!isConsole && profile.tenantId) {
                setTenantLoading(true);
              } else {
                setTenantLoading(false);
              }
              setUserProfile(profile);
              setNeedsOnboarding(!isConsole && !profile.tenantId);
              setProfileLoading(false);
            } else {
              setUserProfile(null);
              setTenantLoading(false);
              if (!isBootstrapAdmin) {
                setNeedsOnboarding(true);
                setProfileLoading(false);
              }
            }
          },
          (error) => {
            if (!cancelled) {
              setProfileLoading(false);
              setTenantLoading(false);
              handleFirestoreError(error, OperationType.GET, `users/${activeUser.uid}`);
            }
          }
        )
      );

      // Pending invites matching verified user's email
      if (userEmail) {
        let platDone = false;
        let compDone = false;
        const markInvitesReady = () => {
          if (!cancelled && platDone && compDone) {
            setInvitesLoaded(true);
          }
        };

        unsubs.push(
          onSnapshot(
            query(collection(db, 'platformInvites'), where('email', '==', userEmail)),
            (snap) => {
              if (cancelled) return;
              const rows = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<PlatformInvite, 'id'>) }))
                .filter((inv) => inv.status === 'pending');
              setPendingPlatformInvites(rows);
              platDone = true;
              markInvitesReady();
            },
            () => {
              if (!cancelled) {
                setPendingPlatformInvites([]);
                platDone = true;
                markInvitesReady();
              }
            }
          )
        );

        unsubs.push(
          onSnapshot(
            query(collection(db, 'companyInvites'), where('email', '==', userEmail)),
            (snap) => {
              if (cancelled) return;
              const rows = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyInvite, 'id'>) }))
                .filter((inv) => inv.status === 'pending');
              setPendingCompanyInvites(rows);
              compDone = true;
              markInvitesReady();
            },
            () => {
              if (!cancelled) {
                setPendingCompanyInvites([]);
                compDone = true;
                markInvitesReady();
              }
            }
          )
        );
      } else {
        setInvitesLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, verificationTick]);

  // Subscribe to tenant and member documents when userProfile.tenantId is present
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !userProfile?.tenantId) {
      setTenant(null);
      setTenantMember(null);
      setTenantLoading(false);
      return;
    }

    let cancelled = false;
    setTenantLoading(true);
    const activeUser = firebaseUser;
    const tid = userProfile.tenantId;
    const uid = activeUser.uid;
    const unsubs: (() => void)[] = [];

    let healedOwnerDocs = false;
    let currentTenantOwnerUid = '';

    async function ensureOwnerMemberAndUserIfNeeded(loadedTenant: Tenant) {
      if (healedOwnerDocs || loadedTenant.ownerUid !== uid) return;
      healedOwnerDocs = true;
      const userEmail = (activeUser.email || loadedTenant.ownerEmail || '').trim().toLowerCase();
      const rawDisplay = (activeUser.displayName || loadedTenant.companyName || 'Proprietário').trim();
      const displayName = (rawDisplay.length >= 2 ? rawDisplay : 'Proprietário').slice(0, 100);

      try {
        const memberRef = doc(db, 'tenants', tid, 'members', uid);
        const memberSnap = await getDoc(memberRef);
        if (!memberSnap.exists()) {
          await setDoc(memberRef, {
            uid,
            tenantId: tid,
            email: userEmail,
            displayName,
            role: 'COMPANY_OWNER',
            permissions: FULL_COMPANY_PERMISSIONS,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const userRef = doc(db, 'users', uid);
        const userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
          await setDoc(userRef, {
            uid,
            email: userEmail,
            displayName,
            phone: loadedTenant.phone || '',
            role: 'COMPANY_OWNER',
            tenantId: tid,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Non-fatal: tenant owner still passes isTenantOwner() in rules
      }
    }

    void (async () => {
      try {
        const tokenRes = await activeUser.getIdTokenResult();
        if (tokenRes.claims.email_verified !== true) {
          await reload(activeUser);
          if (!activeUser.emailVerified) return;
          await activeUser.getIdToken(true);
        }
      } catch {
        // Proceed if cached token is valid
      }
      if (cancelled) return;

      unsubs.push(
        onSnapshot(
          doc(db, 'tenants', tid),
          (snap) => {
            if (cancelled) return;
            if (snap.exists()) {
              const loadedTenant = snap.data() as Tenant;
              currentTenantOwnerUid = loadedTenant.ownerUid || '';
              setTenant(loadedTenant);
              setNeedsOnboarding(false);
              if (currentTenantOwnerUid === uid) {
                void ensureOwnerMemberAndUserIfNeeded(loadedTenant);
              }
            } else {
              setTenant(null);
              setNeedsOnboarding(true);
            }
            setTenantLoading(false);
          },
          (error) => {
            if (cancelled) return;
            setTenantLoading(false);
            handleFirestoreError(error, OperationType.GET, `tenants/${tid}`);
          }
        )
      );

      unsubs.push(
        onSnapshot(
          doc(db, 'tenants', tid, 'members', uid),
          (snap) => {
            if (cancelled) return;
            setTenantMember(snap.exists() ? (snap.data() as TenantMember) : null);
          },
          () => {
            if (!cancelled) setTenantMember(null);
          }
        )
      );
    })();

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [firebaseUser, userProfile?.tenantId, verificationTick]);

  const isSuperAdmin =
    Boolean(firebaseUser?.emailVerified) &&
    isConfiguredSuperAdminEmail(firebaseUser?.email) &&
    (isSuperAdminMarker || Boolean(firebaseUser?.email));

  const effectiveRole: UserRole = isSuperAdmin
    ? 'SUPER_ADMIN'
    : platformAdminDoc?.active
    ? 'PLATFORM_ADMIN'
    : userProfile?.role || tenantMember?.role || 'COMPANY_OWNER';

  const isPlatformConsoleUser =
    Boolean(firebaseUser?.emailVerified) && canAccessPlatformConsole(effectiveRole);

  const subEval =
    !isPlatformConsoleUser && tenant
      ? evaluateTenantSubscription(tenant)
      : { isOperational: true, isBlocked: false, reason: '', daysRemaining: 0 };

  const loginWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const registerWithEmail = useCallback(
    async (params: { displayName: string; email: string; password: string }) => {
      setAuthError(null);
      try {
        const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
        await updateProfile(cred.user, { displayName: params.displayName.trim() });
        await sendEmailVerification(cred.user);
      } catch (err) {
        const msg = mapFirebaseAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    []
  );

  const sendPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const msg = mapFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshUserVerification = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const verified = Boolean(auth.currentUser.emailVerified);
    if (verified) {
      await auth.currentUser.getIdToken(true);
      setProfileLoading(true);
      setFirebaseUser(auth.currentUser);
      setVerificationTick((t) => t + 1);
    }
    return verified;
  }, []);

  const completeTenantOnboarding = useCallback(
    async (params: {
      companyName: string;
      cnpj?: string;
      phone?: string;
      city?: string;
      state?: string;
      planId: PlanId;
    }) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) {
        throw new Error('Usuário não autenticado ou e-mail não verificado.');
      }

      const idToken = await user.getIdToken();
      let serverTrial = computeServerTrialWindow();
      let tenantId = `ten_${user.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20)}`;
      let serverCreated = false;

      // Request authoritative server-side 7-day trial calculation (and atomic write if Admin SDK is permitted)
      const regRes = await fetch('/api/tenants/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          companyName: params.companyName.trim(),
          cnpj: (params.cnpj || '').trim(),
          phone: (params.phone || '').trim(),
          city: (params.city || '').trim(),
          state: (params.state || '').trim().toUpperCase(),
          planId: params.planId,
          requestedRole: 'COMPANY_OWNER',
        }),
      });

      const regData = (await regRes.json()) as {
        ok?: boolean;
        mode?: 'admin_sdk' | 'rules_enforced';
        tenantId?: string;
        trialStartMs?: number;
        trialEndMs?: number;
        trialEndsAtISO?: string;
        error?: string;
      };

      if (!regRes.ok) {
        throw new Error(regData.error || 'Falha ao iniciar período de teste no servidor.');
      }

      if (regData.tenantId) tenantId = regData.tenantId;
      if (regData.trialStartMs && regData.trialEndMs && regData.trialEndsAtISO) {
        serverTrial = {
          trialStartMs: regData.trialStartMs,
          trialEndMs: regData.trialEndMs,
          trialEndsAtISO: regData.trialEndsAtISO,
        };
      }
      serverCreated = regData.mode === 'admin_sdk';

      if (!serverCreated) {
        // Starter Tier: execute sequential rules-enforced writes so exists(/tenants/{tid})
        // and exists(/tenants/{tid}/members/{uid}) pass Firestore rules verification.
        const trialEndTs = Timestamp.fromMillis(serverTrial.trialEndMs);
        const userEmail = (user.email || '').trim().toLowerCase();
        const rawDisplay = (user.displayName || params.companyName || 'Proprietário').trim();
        const displayName = (rawDisplay.length >= 2 ? rawDisplay : 'Proprietário').slice(0, 100);

        const tenantRef = doc(db, 'tenants', tenantId);
        const memberRef = doc(db, 'tenants', tenantId, 'members', user.uid);
        const userRef = doc(db, 'users', user.uid);

        let tenantExists = false;
        try {
          const existingTenantSnap = await getDoc(tenantRef);
          tenantExists = existingTenantSnap.exists();
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, `tenants/${tenantId}`);
        }

        if (!tenantExists) {
          try {
            await setDoc(tenantRef, {
              id: tenantId,
              ownerUid: user.uid,
              ownerEmail: userEmail,
              companyName: params.companyName.trim().slice(0, 120),
              cnpj: (params.cnpj || '').trim().slice(0, 24),
              phone: (params.phone || '').trim().slice(0, 32),
              city: (params.city || '').trim().slice(0, 80),
              state: (params.state || '').trim().toUpperCase().slice(0, 4),
              planId: params.planId,
              status: 'trial',
              trialStartAt: serverTimestamp(),
              trialEndAt: trialEndTs,
              trialEndsAt: serverTrial.trialEndsAtISO,
              currentPeriodEnd: serverTrial.trialEndsAtISO,
              accessExpiresAt: trialEndTs,
              blockedReason: '',
              infinitePayOrderNsu: '',
              infinitePaySlug: '',
              infinitePayStatus: '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, `tenants/${tenantId}`);
          }
        }

        try {
          const existingMemberSnap = await getDoc(memberRef);
          if (!existingMemberSnap.exists()) {
            await setDoc(memberRef, {
              uid: user.uid,
              tenantId,
              email: userEmail,
              displayName,
              role: 'COMPANY_OWNER',
              permissions: FULL_COMPANY_PERMISSIONS,
              active: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `tenants/${tenantId}/members/${user.uid}`);
        }

        try {
          const existingUserSnap = await getDoc(userRef);
          if (!existingUserSnap.exists()) {
            await setDoc(userRef, {
              uid: user.uid,
              email: userEmail,
              displayName,
              phone: (params.phone || '').trim().slice(0, 32),
              role: 'COMPANY_OWNER',
              tenantId,
              active: true,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
        }
      }

      setNeedsOnboarding(false);
    },
    []
  );

  // Automatically provision a 7-day trial company on direct login ('/') when the verified user has no tenant and no pending invites
  useEffect(() => {
    if (
      !firebaseUser ||
      !firebaseUser.emailVerified ||
      authLoading ||
      profileLoading ||
      tenantLoading ||
      !invitesLoaded ||
      isPlatformConsoleUser ||
      tenant ||
      pendingPlatformInvites.length > 0 ||
      pendingCompanyInvites.length > 0 ||
      isSignupRoutePath(window.location.pathname) ||
      autoProvisionAttemptedUidRef.current === firebaseUser.uid
    ) {
      return;
    }

    autoProvisionAttemptedUidRef.current = firebaseUser.uid;
    setAutoProvisioning(true);
    setAutoProvisionError(null);

    const rawName = (
      firebaseUser.displayName ||
      firebaseUser.email?.split('@')[0] ||
      'Minha Transportadora'
    ).trim();
    const defaultCompanyName = (rawName.length >= 2 ? rawName : 'Minha Transportadora').slice(0, 120);

    void completeTenantOnboarding({
      companyName: defaultCompanyName,
      planId: 'basico',
    })
      .catch((err) => {
        setAutoProvisionError(
          err instanceof Error
            ? err.message
            : 'Não foi possível preparar automaticamente o painel da empresa.'
        );
      })
      .finally(() => {
        setAutoProvisioning(false);
      });
  }, [
    firebaseUser,
    authLoading,
    profileLoading,
    tenantLoading,
    invitesLoaded,
    isPlatformConsoleUser,
    tenant,
    pendingPlatformInvites.length,
    pendingCompanyInvites.length,
    autoProvisionRetryTick,
    completeTenantOnboarding,
  ]);

  const acceptPlatformInvite = useCallback(async (invite: PlatformInvite) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Faça login com e-mail verificado para aceitar o convite.');
    }
    const email = (user.email || '').trim().toLowerCase();
    const displayName = (user.displayName || invite.displayName).trim().slice(0, 100);

    try {
      await setDoc(doc(db, 'platformAdmins', user.uid), {
        uid: user.uid,
        email,
        displayName,
        permissions: invite.permissions,
        active: true,
        invitedByUid: invite.invitedByUid,
        inviteId: invite.id,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'platformInvites', invite.id), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });

      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email,
          displayName,
          phone: '',
          role: 'PLATFORM_ADMIN',
          tenantId: '',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setNeedsOnboarding(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `platformAdmins/${user.uid}`);
    }
  }, []);

  const acceptCompanyInvite = useCallback(async (invite: CompanyInvite) => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Faça login com e-mail verificado para aceitar o convite.');
    }
    const email = (user.email || '').trim().toLowerCase();
    const displayName = (user.displayName || invite.displayName).trim().slice(0, 100);

    try {
      await setDoc(doc(db, 'tenants', invite.tenantId, 'members', user.uid), {
        uid: user.uid,
        tenantId: invite.tenantId,
        email,
        displayName,
        role: invite.role,
        permissions: invite.permissions,
        active: true,
        inviteId: invite.id,
        invitedByUid: invite.invitedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await updateDoc(doc(db, 'companyInvites', invite.id), {
        status: 'accepted',
        updatedAt: serverTimestamp(),
      });

      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          uid: user.uid,
          email,
          displayName,
          phone: '',
          role: invite.role,
          tenantId: invite.tenantId,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      setNeedsOnboarding(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `tenants/${invite.tenantId}/members/${user.uid}`);
    }
  }, []);

  const updateAccountProfile = useCallback(
    async (params: { displayName: string; phone: string }) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) {
        throw new Error('Usuário não autenticado ou e-mail não verificado.');
      }
      const cleanName = params.displayName.trim().slice(0, 100);
      const cleanPhone = params.phone.trim().slice(0, 32);
      if (cleanName.length < 2) {
        throw new Error('Informe seu nome com pelo menos 2 caracteres.');
      }

      await updateProfile(user, { displayName: cleanName });

      const userRef = doc(db, 'users', user.uid);
      try {
        await updateDoc(userRef, {
          displayName: cleanName,
          phone: cleanPhone,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
      }

      setUserProfile((prev) => (prev ? { ...prev, displayName: cleanName, phone: cleanPhone } : prev));
    },
    []
  );

  const updateCompanyProfile = useCallback(
    async (params: {
      companyName: string;
      cnpj: string;
      phone: string;
      city: string;
      state: string;
      logoDataUrl?: string;
    }) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) {
        throw new Error('Usuário não autenticado ou e-mail não verificado.');
      }
      if (!tenant) {
        throw new Error('Nenhuma transportadora vinculada à conta.');
      }
      if (tenant.ownerUid !== user.uid && !isSuperAdmin) {
        throw new Error('Apenas o proprietário da empresa pode editar os dados da transportadora.');
      }

      const cleanCompanyName = params.companyName.trim().slice(0, 120);
      if (cleanCompanyName.length < 2) {
        throw new Error('Informe o nome da transportadora com pelo menos 2 caracteres.');
      }

      const cleanCnpj = params.cnpj.trim().slice(0, 24);
      const cleanPhone = params.phone.trim().slice(0, 32);
      const cleanCity = params.city.trim().slice(0, 80);
      const cleanState = params.state.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);

      const updatePayload: Record<string, unknown> = {
        companyName: cleanCompanyName,
        cnpj: cleanCnpj,
        phone: cleanPhone,
        city: cleanCity,
        state: cleanState,
        updatedAt: serverTimestamp(),
      };

      if (typeof params.logoDataUrl === 'string') {
        if (!isValidCompanyLogoDataUrl(params.logoDataUrl)) {
          throw new Error('Formato ou tamanho de logo inválido. Envie uma imagem PNG ou JPG.');
        }
        updatePayload.logoDataUrl = params.logoDataUrl;
      }

      const tenantRef = doc(db, 'tenants', tenant.id);
      try {
        await updateDoc(tenantRef, updatePayload);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.id}`);
      }
    },
    [tenant, isSuperAdmin]
  );

  const updateCompanyLogo = useCallback(
    async (logoDataUrl: string) => {
      const user = auth.currentUser;
      if (!user || !user.emailVerified) {
        throw new Error('Usuário não autenticado ou e-mail não verificado.');
      }
      if (!tenant) {
        throw new Error('Nenhuma transportadora vinculada à conta.');
      }
      const isCompanyAdmin =
        Boolean(tenantMember?.active) &&
        tenantMember?.tenantId === tenant.id &&
        (tenantMember.role === 'COMPANY_OWNER' || tenantMember.role === 'COMPANY_ADMIN');
      if (tenant.ownerUid !== user.uid && !isCompanyAdmin && !isSuperAdmin) {
        throw new Error(
          'Apenas o proprietário ou administrador da empresa pode alterar a logo nos orçamentos.'
        );
      }
      if (!isValidCompanyLogoDataUrl(logoDataUrl)) {
        throw new Error('Formato ou tamanho de logo inválido. Envie uma imagem PNG ou JPG.');
      }

      const tenantRef = doc(db, 'tenants', tenant.id);
      try {
        await updateDoc(tenantRef, {
          logoDataUrl,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `tenants/${tenant.id}`);
      }
    },
    [tenant, tenantMember, isSuperAdmin]
  );

  const changeAccountPassword = useCallback(
    async (params: { currentPassword: string; newPassword: string }) => {
      const user = auth.currentUser;
      if (!user || !user.email) {
        throw new Error('Usuário não autenticado.');
      }
      if (params.newPassword.length < 6) {
        throw new Error('A nova senha deve ter pelo menos 6 caracteres.');
      }
      try {
        const credential = EmailAuthProvider.credential(user.email, params.currentPassword);
        await reauthenticateWithCredential(user, credential);
        await updatePassword(user, params.newPassword);
      } catch (err) {
        const code = (err as { code?: string })?.code || '';
        if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
          throw new Error('A senha atual informada está incorreta.');
        }
        throw new Error(mapFirebaseAuthError(err));
      }
    },
    []
  );

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const getIdToken = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Usuário não autenticado.');
    return auth.currentUser.getIdToken();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        userProfile,
        effectiveRole,
        platformAdminDoc,
        tenant,
        tenantMember,
        plans,
        pendingPlatformInvites,
        pendingCompanyInvites,
        authLoading,
        profileLoading,
        tenantLoading,
        invitesLoaded,
        autoProvisioning,
        autoProvisionError,
        retryAutoProvision,
        needsOnboarding,
        isSuperAdmin,
        isPlatformConsoleUser,
        isSubscriptionBlocked: subEval.isBlocked,
        subscriptionBlockReason: subEval.reason,
        trialDaysRemaining: subEval.daysRemaining,
        authError,
        clearAuthError,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        sendPasswordReset,
        resendVerificationEmail,
        refreshUserVerification,
        completeTenantOnboarding,
        acceptPlatformInvite,
        acceptCompanyInvite,
        updateAccountProfile,
        updateCompanyProfile,
        updateCompanyLogo,
        changeAccountPassword,
        logout,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
