export interface SafeUserSource {
  _id: { toString(): string };
  username: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
  status: string;
  lastSeen: Date;
  isVerified: boolean;
  onboardingComplete: boolean;
}

/**
 * The public user shape sent to clients. Keep `id` as the Mongo `_id` and do
 * not add internal identity fields such as `firebaseUid`.
 */
export function toSafeUser(user: SafeUserSource) {
  return {
    id: user._id.toString(),
    username: user.username,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    status: user.status,
    lastSeen: user.lastSeen,
    isVerified: user.isVerified,
    onboardingComplete: Boolean(user.onboardingComplete),
  };
}
