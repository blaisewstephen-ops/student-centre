import { User } from '../types/models';

export function normalizeUser(raw: any): User {
  return {
    id: raw._id || raw.id,
    username: raw.username,
    email: raw.email,
    displayName: raw.displayName,
    institution: raw.institution || '',
    program: raw.program || '',
    avatarUrl: raw.avatarUrl,
    coverImageUrl: raw.coverImageUrl,
    bio: raw.bio,
    quote: raw.quote || '',
    preferences: {
      favoriteBooks: raw.preferences?.favoriteBooks || [],
      academicAssociations: raw.preferences?.academicAssociations || [],
      technologyInterests: raw.preferences?.technologyInterests || [],
    },
    status: raw.status,
    lastSeen: raw.lastSeen,
    isVerified: raw.isVerified,
    onboardingComplete: Boolean(raw.onboardingComplete),
  };
}
