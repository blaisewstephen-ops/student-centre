export interface SafeUserSource {
  _id: { toString(): string };
  username: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  coverImageUrl?: string;
  bio?: string;
  quote?: string;
  preferences?: {
    favoriteBooks?: string[];
    academicAssociations?: string[];
    technologyInterests?: string[];
  };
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
    coverImageUrl: user.coverImageUrl,
    bio: user.bio,
    quote: user.quote || '',
    preferences: {
      favoriteBooks: user.preferences?.favoriteBooks || [],
      academicAssociations: user.preferences?.academicAssociations || [],
      technologyInterests: user.preferences?.technologyInterests || [],
    },
    status: user.status,
    lastSeen: user.lastSeen,
    isVerified: user.isVerified,
    onboardingComplete: Boolean(user.onboardingComplete),
  };
}
