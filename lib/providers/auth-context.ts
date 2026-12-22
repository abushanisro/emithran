'use client';

import { createContext, useContext } from 'react';

export type OrganizationRole = 'viewer' | 'member' | 'admin' | 'owner';

export interface AuthUser {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string; avatar_url?: string; [key: string]: unknown };
  organizationRole?: OrganizationRole | null;
  platformAdmin?: boolean;
}

export function isOrganizationAdmin(user: AuthUser | null | undefined): boolean {
  return user?.organizationRole === 'admin' || user?.organizationRole === 'owner';
}

export interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  accessDenied?: boolean;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined)
    throw new Error('useAuth must be used within an AuthProvider');
  return context;
}

export function useAuthReady() {
  const { loading } = useAuth();
  return !loading;
}
