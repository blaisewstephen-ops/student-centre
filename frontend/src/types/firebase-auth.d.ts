/**
 * `@firebase/auth` resolves to its React Native build through Metro's
 * `react-native` condition, which exports `getReactNativePersistence`.
 * TypeScript resolves the default `auth-public.d.ts` entry instead, so mirror
 * the React Native export here.
 */
import type { Persistence } from 'firebase/auth';

declare module 'firebase/auth' {
  export function getReactNativePersistence(storage: unknown): Persistence;
}
