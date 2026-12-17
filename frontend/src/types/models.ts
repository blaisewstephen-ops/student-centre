export type UserStatus = 'online' | 'offline' | 'away';

export interface UserPreferences {
  favoriteBooks: string[];
  academicAssociations: string[];
  technologyInterests: string[];
}

export interface User {
  id: string;
  username: string;
  email: string;
  displayName?: string;
  institution?: string;
  program?: string;
  avatarUrl?: string | null;
  coverImageUrl?: string | null;
  bio?: string | null;
  quote?: string;
  preferences?: UserPreferences;
  status?: UserStatus;
  lastSeen?: string | null;
  isVerified?: boolean;
  onboardingComplete?: boolean;
  isDeleted?: boolean;
}

export type InstitutionCategory =
  | 'university'
  | 'college'
  | 'polytechnic'
  | 'national_polytechnic'
  | 'tvet'
  | 'vocational'
  | 'specialized'
  | 'other';

export type AcademicUnitCategory = 'mainUnits' | 'commonUnits' | 'otherUnits';

export interface AcademicUnitDetail {
  category: AcademicUnitCategory;
  unit: string;
  fullName?: string;
  code?: string;
}

export interface AcademicPeriodArchive {
  periodKey: string;
  academicYear: string;
  yearOfStudy?: string;
  semester: number;
  archivedAt: string;
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
  unitDetails?: AcademicUnitDetail[];
}

export interface AcademicProfile {
  id: string;
  country: string;
  institution: string;
  institutionCategory?: InstitutionCategory;
  levelOfStudy: string;
  yearOfStudy: string;
  program: string;
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
  unitDetails?: AcademicUnitDetail[];
  academicHistory?: AcademicPeriodArchive[];
  subjectCombinations?: string[];
  activeUnit: string;
  shareCode: string;
}

export interface Conversation {
  id: string;
  participants: User[];
  isGroup: boolean;
  groupName?: string | null;
  groupAvatarUrl?: string | null;
  unreadCount?: number;
  createdAt?: string;
  updatedAt?: string;
  lastMessageAt?: string | null;
  lastMessage?: Message | null;
}

export interface MessageReplyPreview {
  id: string;
  content: string;
  sender: Pick<User, 'id' | 'username' | 'displayName'>;
}

export interface Message {
  id: string;
  _id?: string;
  clientMessageId?: string;
  pendingDelivery?: boolean;
  pendingEdit?: boolean;
  conversation: string;
  sender: User;
  content: string;
  attachment?: string | null;
  attachmentUrl?: string | null;
  mediaUrl?: string | null;
  
attachmentType?: 'image' | 'video' | 'file' | 'audio' | null;
  attachmentName?: string | null;
  attachmentMimeType?: string | null;
  attachmentExtension?: string | null;
  readBy?: string[];
  deliveredTo?: string[];
  isDeleted?: boolean;
  isEdited?: boolean;
  replyTo?: MessageReplyPreview | null;
  deletedFor?: string[];
  locallyDeletedFor?: string[];
  createdAt?: string;
  updatedAt?: string;
}
