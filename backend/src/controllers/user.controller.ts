import { Request, Response } from 'express';
import { User } from '../models/User';
import { AcademicProfile } from '../models/AcademicProfile';
import { Peer } from '../models/Peer';
import { Notification } from '../models/Notification';
import { Types } from 'mongoose';


export async function updateOwnProfileDetails(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updates: Record<string, unknown> = {};

    if (Object.prototype.hasOwnProperty.call(body, 'quote')) {
      if (typeof body.quote !== 'string') {
        return res.status(400).json({ message: 'Quote must be text.' });
      }

      const quote = body.quote.trim();
      if (quote.length > 180) {
        return res.status(400).json({ message: 'Quote must be 180 characters or fewer.' });
      }
      updates.quote = quote;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'preferences')) {
      const incoming = body.preferences;
      const allowed = [
        'favoriteBooks',
        'academicAssociations',
        'technologyInterests',
      ] as const;

      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        return res.status(400).json({ message: 'Preferences must be an object.' });
      }

      const unknownKeys = Object.keys(incoming).filter(
        key => !allowed.includes(key as typeof allowed[number])
      );
      if (unknownKeys.length) {
        return res.status(400).json({ message: 'Unsupported preference category.' });
      }

      const user = await User.findById(userId);
      if (!user) {
        return res.status(404).json({ message: 'User not found.' });
      }

      const nextPreferences = {
        favoriteBooks: [...(user.preferences?.favoriteBooks || [])],
        academicAssociations: [...(user.preferences?.academicAssociations || [])],
        technologyInterests: [...(user.preferences?.technologyInterests || [])],
      };

      for (const category of allowed) {
        if (!Object.prototype.hasOwnProperty.call(incoming, category)) continue;

        const values = incoming[category];
        if (!Array.isArray(values) || values.length > 30) {
          return res.status(400).json({
            message: 'Each preference category can contain up to 30 entries.',
          });
        }

        const seen = new Set<string>();
        const cleaned: string[] = [];

        for (const value of values) {
          if (typeof value !== 'string') {
            return res.status(400).json({ message: 'Preference entries must be text.' });
          }

          const item = value.trim();
          if (!item || item.length > 100) {
            return res.status(400).json({
              message: 'Each preference must contain 1 to 100 characters.',
            });
          }

          const key = item.toLocaleLowerCase();
          if (!seen.has(key)) {
            seen.add(key);
            cleaned.push(item);
          }
        }

        nextPreferences[category] = cleaned;
      }

      updates.preferences = nextPreferences;
      user.preferences = nextPreferences;
      if (Object.prototype.hasOwnProperty.call(updates, 'quote')) {
        user.quote = updates.quote as string;
      }
      await user.save();

      return res.status(200).json({
        message: 'Profile details updated.',
        quote: user.quote || '',
        preferences: {
          favoriteBooks: user.preferences?.favoriteBooks || [],
          academicAssociations: user.preferences?.academicAssociations || [],
          technologyInterests: user.preferences?.technologyInterests || [],
        },
      });
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No profile details were provided.' });
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    return res.status(200).json({
      message: 'Profile details updated.',
      quote: user.quote || '',
      preferences: {
        favoriteBooks: user.preferences?.favoriteBooks || [],
        academicAssociations: user.preferences?.academicAssociations || [],
        technologyInterests: user.preferences?.technologyInterests || [],
      },
    });
  } catch (error) {
    console.error('[User] Profile details update error:', error);
    return res.status(500).json({ message: 'Failed to update profile details.' });
  }
}

export async function getUserProfile(req: Request, res: Response) {
  try {
    const routeUserId = req.params.userId;
    const userId = Array.isArray(routeUserId) ? routeUserId[0] : routeUserId;

    if (typeof userId !== 'string' || !Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ message: 'Invalid user ID.' });
    }

    const user = await User.findById(userId)
      .select(
        '_id username displayName avatarUrl coverImageUrl bio quote ' +
        'preferences.favoriteBooks preferences.academicAssociations ' +
        'preferences.technologyInterests'
      )
      .lean();

    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const academic = await AcademicProfile.findOne({
      user: new Types.ObjectId(userId),
    })
      .select(
        'country institution institutionCategory levelOfStudy yearOfStudy ' +
        'program subjectCombinations'
      )
      .lean();

    const program = academic?.program || '';
    const isEducationProgram = /\beducation(al)?\b/i.test(program);

    const visitorUser = {
      id: String(user._id),
      displayName: user.displayName || user.username || 'Student',
      avatarUrl: user.avatarUrl || null,
      coverImageUrl: user.coverImageUrl || null,
      bio: user.bio || null,
      quote: user.quote || '',
      preferences: {
        favoriteBooks: Array.isArray(user.preferences?.favoriteBooks)
          ? user.preferences.favoriteBooks : [],
        academicAssociations: Array.isArray(user.preferences?.academicAssociations)
          ? user.preferences.academicAssociations : [],
        technologyInterests: Array.isArray(user.preferences?.technologyInterests)
          ? user.preferences.technologyInterests : [],
      },
    };

    const academicProfile = academic ? {
      country: academic.country || '',
      institution: academic.institution || '',
      institutionCategory: academic.institutionCategory || '',
      levelOfStudy: academic.levelOfStudy || '',
      yearOfStudy: academic.yearOfStudy || '',
      program,
      ...(isEducationProgram && Array.isArray(academic.subjectCombinations)
        ? { subjectCombinations: academic.subjectCombinations }
        : {}),
    } : null;

    return res.status(200).json({
      user: visitorUser,
      academicProfile,
    });
  } catch (error) {
    console.error('[User] GetProfile error:', error);
    return res.status(500).json({ message: 'Failed to fetch profile.' });
  }
}

export async function updateOwnProfile(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const { displayName, bio } = req.body;

    if (req.body?.avatarUrl !== undefined) {
      return res.status(400).json({
        message: 'Profile images must be changed through the secure image upload endpoint.',
      });
    }

    const updates: Partial<{ displayName: string; bio: string }> = {};

    if (displayName !== undefined) {
      if (typeof displayName !== 'string' || displayName.trim().length === 0) {
        return res.status(400).json({ message: 'Display name cannot be empty' });
      }
      if (displayName.length > 50) {
        return res.status(400).json({ message: 'Display name too long (max 50 chars)' });
      }
      updates.displayName = displayName.trim();
    }

    if (bio !== undefined) {
      if (typeof bio !== 'string' || bio.length > 160) {
        return res.status(400).json({ message: 'Bio must be 160 characters or fewer' });
      }
      updates.bio = bio;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No valid fields to update' });
    }

    const user = await User.findByIdAndUpdate(userId, updates, {
      new: true,
      runValidators: true,
    });

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({ user });
  } catch (error) {
    console.error('[User] UpdateProfile error:', error);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
}

export async function searchUsers(req: Request, res: Response) {
  try {
    const { q } = req.query;
    const currentUserId = req.user?.userId;

    if (!q || typeof q !== 'string' || q.trim().length === 0) {
      return res.status(400).json({ message: 'Search query is required' });
    }

    const searchRegex = new RegExp(q.trim(), 'i');

    const users = await User.find({
      _id: { $ne: currentUserId },
      $or: [{ username: searchRegex }, { displayName: searchRegex }],
    })
      .select('username displayName avatarUrl status')
      .limit(20);

    return res.status(200).json({ users });
  } catch (error) {
    console.error('[User] SearchUsers error:', error);
    return res.status(500).json({ message: 'Search failed' });
  }
}

function getOptionalUserPagination(req: Request) {
  if (req.query.offset === undefined && req.query.limit === undefined) {
    return null;
  }

  const rawOffset = Number.parseInt(String(req.query.offset ?? '0'), 10);
  const rawLimit = Number.parseInt(String(req.query.limit ?? '20'), 10);

  return {
    offset: Number.isFinite(rawOffset) ? Math.max(0, rawOffset) : 0,
    limit: Number.isFinite(rawLimit)
      ? Math.min(20, Math.max(1, rawLimit))
      : 20,
  };
}

export async function getUserDirectory(req: Request, res: Response) {
  try {
    const currentUserId = req.user?.userId;
    const pagination = getOptionalUserPagination(req);

    const peerRecords = await Peer.find({
      status: 'accepted',
      $or: [{ user: currentUserId }, { peer: currentUserId }],
    }).select('user peer').lean();

    const peerIds = peerRecords.map((record) =>
      record.user.toString() === currentUserId
        ? record.peer
        : record.user
    );

    const usersQuery = User.find({
      _id: { $ne: currentUserId, $nin: peerIds },
    })
      .select('username displayName avatarUrl status')
      .sort({ displayName: 1, _id: 1 });

    if (pagination) {
      usersQuery.skip(pagination.offset).limit(pagination.limit + 1);
    }

    const fetchedUsers = await usersQuery.lean();
    const hasMore = pagination
      ? fetchedUsers.length > pagination.limit
      : false;
    const users = pagination
      ? fetchedUsers.slice(0, pagination.limit)
      : fetchedUsers;

    const userIds = users.map((user) => user._id);

    const profiles = await AcademicProfile.find({
      user: { $in: userIds },
    })
      .select('user program')
      .lean();

    const programByUserId = new Map(
      profiles.map((profile) => [
        profile.user.toString(),
        profile.program,
      ])
    );

    const directory = users.map((user) => ({
      ...user,
      program: programByUserId.get(user._id.toString()) || '',
    }));

    return res.status(200).json({
      users: directory,
      ...(pagination
        ? {
            nextOffset: pagination.offset + users.length,
            hasMore,
          }
        : {}),
    });
  } catch (error) {
    console.error('[User] Directory error:', error);
    return res.status(500).json({ message: 'Failed to fetch user directory' });
  }
}


export async function getMyPeers(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });

    const pagination = getOptionalUserPagination(req);

    const records = await Peer.find({
      status: 'accepted',
      $or: [{ user: userId }, { peer: userId }],
    }).select('user peer').lean();

    const peerIds = records.map((record) =>
      record.user.toString() === userId
        ? record.peer
        : record.user
    );

    const usersQuery = User.find({ _id: { $in: peerIds } })
      .select('username displayName avatarUrl status')
      .sort({ displayName: 1, _id: 1 });

    if (pagination) {
      usersQuery.skip(pagination.offset).limit(pagination.limit + 1);
    }

    const fetchedUsers = await usersQuery.lean();
    const hasMore = pagination
      ? fetchedUsers.length > pagination.limit
      : false;
    const users = pagination
      ? fetchedUsers.slice(0, pagination.limit)
      : fetchedUsers;

    const pageUserIds = users.map((item) => item._id);

    const profiles = await AcademicProfile.find({
      user: { $in: pageUserIds },
    }).select('user program').lean();

    const programs = new Map(
      profiles.map((profile) => [profile.user.toString(), profile.program])
    );

    return res.status(200).json({
      users: users.map((item) => ({
        ...item,
        program: programs.get(item._id.toString()) || '',
      })),
      ...(pagination
        ? {
            nextOffset: pagination.offset + users.length,
            hasMore,
          }
        : {}),
    });
  } catch (error) {
    console.error('[Peer] Fetch error:', error);
    return res.status(500).json({ message: 'Failed to fetch peers' });
  }
}


function routeUserId(req: Request): string {
  const value = req.params.userId;
  return Array.isArray(value) ? value[0] : value;
}

export async function getMyPeerRequests(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    if (!userId) return res.status(401).json({ message: 'Unauthorized' });

    const requests = await Peer.find({
      user: userId,
      $or: [{ status: 'pending' }, { status: { $exists: false } }],
    }).select('peer').lean();

    return res.status(200).json({
      userIds: requests.map((request) => request.peer.toString()),
    });
  } catch (error) {
    console.error('[Peer] Request list error:', error);
    return res.status(500).json({ message: 'Failed to fetch peer requests' });
  }
}

export async function requestPeer(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const targetId = routeUserId(req);

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    if (!Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: 'Invalid student ID' });
    }
    if (userId === targetId) {
      return res.status(400).json({ message: 'You cannot request yourself' });
    }

    const target = await User.findById(targetId).select('_id').lean();
    if (!target) return res.status(404).json({ message: 'Student not found' });

    const alreadyConnected = await Peer.findOne({
      status: 'accepted',
      $or: [
        { user: userId, peer: targetId },
        { user: targetId, peer: userId },
      ],
    }).lean();

    if (alreadyConnected) {
      return res.status(409).json({ message: 'You are already peers' });
    }

    const existingPendingRequest = await Peer.findOne({
      user: userId, peer: targetId,
      $or: [{ status: 'pending' }, { status: { $exists: false } }],
    }).lean();

    await Peer.updateOne(
      { user: userId, peer: targetId },
      { $set: { status: 'pending' }, $setOnInsert: { user: userId, peer: targetId } },
      { upsert: true }
    );

    if (!existingPendingRequest) {
      await Notification.create({
        recipient: targetId, sender: userId,
        type: 'peer_request', content: 'You received a new peer request.',
      });
    }

    return res.status(200).json({ message: 'Peer requested successfully' });
  } catch (error) {
    console.error('[Peer] Request error:', error);
    return res.status(500).json({ message: 'Failed to send peer request' });
  }
}

export async function cancelPeerRequest(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const targetId = routeUserId(req);

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    if (!Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: 'Invalid student ID' });
    }

    await Peer.deleteOne({
      user: userId,
      peer: targetId,
      $or: [{ status: 'pending' }, { status: { $exists: false } }],
    });
    await Notification.deleteMany({
      recipient: targetId, sender: userId, type: 'peer_request',
    });

    return res.status(200).json({ message: 'Peer request cancelled' });
  } catch (error) {
    console.error('[Peer] Cancel error:', error);
    return res.status(500).json({ message: 'Failed to cancel peer request' });
  }
}

export async function rejectPeerRequest(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const requesterId = routeUserId(req);

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    if (!Types.ObjectId.isValid(requesterId)) {
      return res.status(400).json({ message: 'Invalid student ID' });
    }

    const request = await Peer.findOneAndDelete({
      user: requesterId,
      peer: userId,
      $or: [{ status: 'pending' }, { status: { $exists: false } }],
    });

    if (!request) {
      return res.status(404).json({ message: 'Pending peer request not found' });
    }

    await Notification.updateMany(
      { recipient: userId, sender: requesterId, type: 'peer_request' },
      { $set: { actionTaken: true, isRead: true } }
    );

    return res.status(200).json({ message: 'Peer request rejected' });
  } catch (error) {
    console.error('[Peer] Reject error:', error);
    return res.status(500).json({ message: 'Failed to reject peer request' });
  }
}

export async function acceptPeerRequest(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const requesterId = routeUserId(req);

    if (!userId) return res.status(401).json({ message: 'Unauthorized' });
    if (!Types.ObjectId.isValid(requesterId)) {
      return res.status(400).json({ message: 'Invalid student ID' });
    }

    const request = await Peer.findOneAndUpdate(
      {
        user: requesterId,
        peer: userId,
        $or: [{ status: 'pending' }, { status: { $exists: false } }],
      },
      { $set: { status: 'accepted' } },
      { new: true }
    );

    if (!request) {
      return res.status(404).json({ message: 'Pending peer request not found' });
    }

    await Peer.updateOne(
      { user: userId, peer: requesterId },
      { $set: { status: 'accepted' }, $setOnInsert: { user: userId, peer: requesterId } },
      { upsert: true }
    );
    await Notification.updateMany(
      { recipient: userId, sender: requesterId, type: 'peer_request' },
      { $set: { actionTaken: true, isRead: true } }
    );

    return res.status(200).json({ message: 'Peer request accepted' });
  } catch (error) {
    console.error('[Peer] Accept error:', error);
    return res.status(500).json({ message: 'Failed to accept peer request' });
  }
}


export async function getMuteStatus(req: Request, res: Response) {
  try {
    const currentUserId = req.user?.userId;
    const targetId = Array.isArray(req.params.userId)
      ? (req.params.userId[0] ?? '')
      : req.params.userId;

    if (!currentUserId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }
    if (!Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    const currentUser = await User.findById(currentUserId).select('mutedUsers');
    if (!currentUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isMuted = (currentUser.mutedUsers || []).some(
      (id: Types.ObjectId) => id.toString() === targetId
    );

    return res.status(200).json({ isMuted });
  } catch (error) {
    console.error('[User] GetMuteStatus error:', error);
    return res.status(500).json({ message: 'Failed to fetch mute status' });
  }
}

export async function muteUser(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const targetId = Array.isArray(req.params.userId)
      ? (req.params.userId[0] ?? '')
      : req.params.userId;

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }
    if (userId === targetId) {
      return res.status(400).json({ message: 'You cannot mute yourself' });
    }

    const target = await User.findById(targetId).select('_id');
    if (!target) return res.status(404).json({ message: 'User not found' });

    await User.findByIdAndUpdate(userId, {
      $addToSet: { mutedUsers: target._id },
    });

    return res.status(200).json({ message: 'User muted' });
  } catch (error) {
    console.error('[User] Mute error:', error);
    return res.status(500).json({ message: 'Failed to mute user' });
  }
}

export async function unmuteUser(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const targetId = Array.isArray(req.params.userId)
      ? (req.params.userId[0] ?? '')
      : req.params.userId;

    if (!userId) return res.status(401).json({ message: 'Authentication required' });
    if (!Types.ObjectId.isValid(targetId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    await User.findByIdAndUpdate(userId, {
      $pull: { mutedUsers: targetId },
    });

    return res.status(200).json({ message: 'User unmuted' });
  } catch (error) {
    console.error('[User] Unmute error:', error);
    return res.status(500).json({ message: 'Failed to unmute user' });
  }
}


export async function registerPushToken(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const token = req.body?.token;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    if (
      typeof token !== 'string' ||
      !/^(ExpoPushToken|ExponentPushToken)\[[^\]]+\]$/.test(token)
    ) {
      return res.status(400).json({ message: 'Invalid Expo push token' });
    }

    // A device token must belong to only one account at a time.
    await User.updateMany(
      { pushTokens: token, _id: { $ne: userId } },
      { $pull: { pushTokens: token } }
    );

    await User.findByIdAndUpdate(
      userId,
      { $addToSet: { pushTokens: token } }
    );

    return res.status(200).json({ message: 'Push token registered' });
  } catch (error) {
    console.error('[Push] Token registration error:', error);
    return res.status(500).json({ message: 'Could not register push token' });
  }
}

export async function unregisterPushToken(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;
    const token = req.body?.token;

    if (!userId) {
      return res.status(401).json({ message: 'Authentication required' });
    }
    if (typeof token !== 'string' || token.length > 200) {
      return res.status(400).json({ message: 'Invalid push token' });
    }

    await User.findByIdAndUpdate(
      userId,
      { $pull: { pushTokens: token } }
    );

    return res.status(200).json({ message: 'Push token removed' });
  } catch (error) {
    console.error('[Push] Token removal error:', error);
    return res.status(500).json({ message: 'Could not remove push token' });
  }
}
