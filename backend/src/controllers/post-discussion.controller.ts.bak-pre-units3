import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { AcademicProfile } from '../models/AcademicProfile';
import { Post } from '../models/Post';
import { PostDiscussion, PostDiscussionKind } from '../models/PostDiscussion';
import { createNotification } from '../utils/notify';
import { matchOwnedCourseUnit, normalizeCourseUnitKey } from '../utils/posts';

const AUTHOR_FIELDS = 'displayName username avatarUrl';

function getParam(req: Request, name: string): string {
  const value = req.params[name];
  return Array.isArray(value) ? value[0] || '' : value || '';
}

function getProfileUnits(profile: {
  mainUnits: string[];
  commonUnits: string[];
  otherUnits: string[];
}): string[] {
  return [
    ...(profile.mainUnits || []),
    ...(profile.commonUnits || []),
    ...(profile.otherUnits || []),
  ];
}

function getKind(value: unknown): PostDiscussionKind | null {
  return value === 'comment' || value === 'challenge' ? value : null;
}

async function getAuthorizedPost(req: Request) {
  const userId = req.user?.userId;
  const postId = getParam(req, 'postId');

  if (!userId || !Types.ObjectId.isValid(userId)) {
    return { error: 'AUTH' as const };
  }

  if (!Types.ObjectId.isValid(postId)) {
    return { error: 'NOT_FOUND' as const };
  }

  const post = await Post.findById(postId).select('_id author courseUnit courseUnitKey');
  if (!post) return { error: 'NOT_FOUND' as const };

  const profile = await AcademicProfile.findOne({ user: userId })
    .select('mainUnits commonUnits otherUnits');

  if (!profile) return { error: 'FORBIDDEN' as const };

  const ownedUnit = matchOwnedCourseUnit(getProfileUnits(profile), post.courseUnit);

  if (
    !ownedUnit ||
    normalizeCourseUnitKey(ownedUnit) !== post.courseUnitKey
  ) {
    return { error: 'FORBIDDEN' as const };
  }

  return { post, userId };
}

function sendAuthorizationError(
  res: Response,
  result: { error?: 'AUTH' | 'NOT_FOUND' | 'FORBIDDEN' }
): boolean {
  if (!result.error) return false;

  if (result.error === 'AUTH') {
    res.status(401).json({ message: 'Authentication required.' });
  } else if (result.error === 'FORBIDDEN') {
    res.status(403).json({ message: 'You cannot access this post discussion.' });
  } else {
    res.status(404).json({ message: 'Post not found.' });
  }

  return true;
}

function discussionDto(item: any) {
  const author =
    item.author && typeof item.author === 'object'
      ? item.author
      : null;

  return {
    id: item._id.toString(),
    postId: item.post?.toString?.() || '',
    kind: item.kind,
    author: author?.displayName || 'Student',
    authorId: author?._id?.toString?.() || item.author?.toString?.() || '',
    username: author?.username || '',
    avatar: author?.avatarUrl || '',
    text: item.text,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    replies: [],
  };
}

function buildDiscussionTree(items: any[]) {
  const nodes = new Map<string, any>();

  for (const item of items) {
    const node = discussionDto(item);
    nodes.set(node.id, node);
  }

  const roots: any[] = [];

  for (const item of items) {
    const id = item._id.toString();
    const node = nodes.get(id);
    const parentId = item.parentDiscussion?.toString?.() || '';

    if (parentId && nodes.has(parentId)) {
      nodes.get(parentId).replies.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export async function getPostDiscussions(req: Request, res: Response) {
  try {
    const access = await getAuthorizedPost(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const kind = getKind(req.query.kind);
    if (!kind) {
      return res.status(400).json({ message: 'Choose comment or challenge.' });
    }

    const PAGE_SIZE = 10;
    const cursorValue = typeof req.query.cursor === 'string'
      ? req.query.cursor
      : '';
    const targetId = typeof req.query.targetDiscussionId === 'string'
      ? req.query.targetDiscussionId
      : '';

    let cursorDate: Date | null = null;
    let cursorObjectId: Types.ObjectId | null = null;

    if (cursorValue) {
      try {
        const decoded = JSON.parse(
          Buffer.from(cursorValue, 'base64url').toString('utf8')
        );
        const parsedDate = new Date(decoded.createdAt);

        if (
          !Types.ObjectId.isValid(decoded.id) ||
          !Number.isFinite(parsedDate.getTime())
        ) {
          return res.status(400).json({ message: 'Invalid discussion cursor.' });
        }

        cursorDate = parsedDate;
        cursorObjectId = new Types.ObjectId(decoded.id);
      } catch {
        return res.status(400).json({ message: 'Invalid discussion cursor.' });
      }
    }

    const rootQuery: any = {
      post: access.post._id,
      kind,
      parentDiscussion: null,
    };

    if (cursorDate && cursorObjectId) {
      rootQuery.$or = [
        { createdAt: { $lt: cursorDate } },
        { createdAt: cursorDate, _id: { $lt: cursorObjectId } },
      ];
    }

    const [rootPage, totalCount] = await Promise.all([
      PostDiscussion.find(rootQuery)
        .sort({ createdAt: -1, _id: -1 })
        .limit(PAGE_SIZE + 1)
        .lean(),
      PostDiscussion.countDocuments({
        post: access.post._id,
        kind,
        parentDiscussion: null,
      }),
    ]);

    const hasMore = rootPage.length > PAGE_SIZE;
    const pageRoots = rootPage.slice(0, PAGE_SIZE);
    const nextRoot = pageRoots[pageRoots.length - 1];

    // Include a notification-linked thread even when it is outside page one.
    if (targetId && Types.ObjectId.isValid(targetId)) {
      let target = await PostDiscussion.findOne({
        _id: targetId,
        post: access.post._id,
        kind,
      }).select('_id parentDiscussion').lean();

      const visited = new Set<string>();

      while (target?.parentDiscussion) {
        const parentId = target.parentDiscussion.toString();
        if (visited.has(parentId)) break;
        visited.add(parentId);

        const parent = await PostDiscussion.findOne({
          _id: target.parentDiscussion,
          post: access.post._id,
          kind,
        }).select('_id parentDiscussion').lean();

        if (!parent) break;
        target = parent;
      }

      if (target && !pageRoots.some(item => item._id.toString() === target!._id.toString())) {
        const targetRoot = await PostDiscussion.findOne({
          _id: target._id,
          post: access.post._id,
          kind,
          parentDiscussion: null,
        }).lean();

        if (targetRoot) pageRoots.push(targetRoot);
      }
    }

    // Load every reply beneath the selected roots so no thread is split
    // across pages or returned with missing parents.
    const allIds = new Map<string, Types.ObjectId>();
    let frontier = pageRoots.map(item => item._id as Types.ObjectId);

    for (const root of pageRoots) {
      allIds.set(root._id.toString(), root._id as Types.ObjectId);
    }

    while (frontier.length > 0) {
      const children = await PostDiscussion.find({
        post: access.post._id,
        kind,
        parentDiscussion: { $in: frontier },
      }).select('_id').lean();

      const nextFrontier: Types.ObjectId[] = [];

      for (const child of children) {
        const childId = child._id as Types.ObjectId;
        const key = childId.toString();

        if (!allIds.has(key)) {
          allIds.set(key, childId);
          nextFrontier.push(childId);
        }
      }

      frontier = nextFrontier;
    }

    const allItems = allIds.size > 0
      ? await PostDiscussion.find({ _id: { $in: [...allIds.values()] } })
          .populate('author', AUTHOR_FIELDS)
          .sort({ createdAt: -1, _id: -1 })
          .lean()
      : [];

    const nextCursor = hasMore && nextRoot
      ? Buffer.from(JSON.stringify({
          createdAt: nextRoot.createdAt,
          id: nextRoot._id.toString(),
        })).toString('base64url')
      : null;

    return res.status(200).json({
      discussions: buildDiscussionTree(allItems),
      totalCount,
      hasMore,
      nextCursor,
    });
  } catch (error) {
    console.error('getPostDiscussions error:', error);
    return res.status(500).json({ message: 'Unable to load post discussion.' });
  }
}

export async function createPostDiscussion(req: Request, res: Response) {
  try {
    const access = await getAuthorizedPost(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const kind = getKind(req.body?.kind);
    if (!kind) {
      return res.status(400).json({ message: 'Choose comment or challenge.' });
    }

    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text || text.length > 2000) {
      return res.status(400).json({
        message: 'Text must contain between 1 and 2000 characters.',
      });
    }

    let parentDiscussion: Types.ObjectId | null = null;
    const parentId = req.body?.parentId;

    if (parentId !== undefined && parentId !== null && parentId !== '') {
      if (typeof parentId !== 'string' || !Types.ObjectId.isValid(parentId)) {
        return res.status(400).json({ message: 'Invalid parent discussion.' });
      }

      const parent = await PostDiscussion.findOne({
        _id: parentId,
        post: access.post._id,
        kind,
      }).select('_id author');

      if (!parent) {
        return res.status(404).json({ message: 'Parent discussion not found.' });
      }

      parentDiscussion = parent._id;
    }

    const item = await PostDiscussion.create({
      post: access.post._id,
      kind,
      author: new Types.ObjectId(access.userId),
      parentDiscussion,
      text,
    });

    await item.populate('author', AUTHOR_FIELDS);

    const recipientId = parentDiscussion
      ? (await PostDiscussion.findById(parentDiscussion).select('author'))?.author?.toString()
      : access.post.author?.toString();

    if (recipientId && recipientId !== access.userId) {
      const sender = item.author as any;
      const senderName = sender?.displayName?.trim()
        || sender?.username?.trim()
        || 'Student';

      const content = parentDiscussion
        ? `${senderName} replied to your ${kind}`
        : kind === 'comment'
          ? `${senderName} commented on your post`
          : `${senderName} challenged your post`;

      void createNotification({
        recipientId,
        senderId: access.userId,
        type: 'discussion',
        content,
        postId: access.post._id.toString(),
        discussionId: item._id.toString(),
        discussionKind: kind,
        ...(parentDiscussion
          ? { parentDiscussionId: parentDiscussion.toString() }
          : {}),
      });
    }

    return res.status(201).json({ discussion: discussionDto(item) });
  } catch (error) {
    console.error('createPostDiscussion error:', error);
    return res.status(500).json({ message: 'Unable to create discussion.' });
  }
}

export async function updatePostDiscussion(req: Request, res: Response) {
  try {
    const access = await getAuthorizedPost(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const discussionId = getParam(req, 'discussionId');
    if (!Types.ObjectId.isValid(discussionId)) {
      return res.status(404).json({ message: 'Discussion not found.' });
    }

    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text || text.length > 2000) {
      return res.status(400).json({
        message: 'Text must contain between 1 and 2000 characters.',
      });
    }

    const item = await PostDiscussion.findOneAndUpdate(
      {
        _id: discussionId,
        post: access.post._id,
        author: new Types.ObjectId(access.userId),
      },
      { $set: { text } },
      { new: true, runValidators: true }
    ).populate('author', AUTHOR_FIELDS);

    if (!item) {
      return res.status(404).json({
        message: 'Discussion not found or you are not its author.',
      });
    }

    return res.status(200).json({ discussion: discussionDto(item) });
  } catch (error) {
    console.error('updatePostDiscussion error:', error);
    return res.status(500).json({ message: 'Unable to update discussion.' });
  }
}

export async function deletePostDiscussion(req: Request, res: Response) {
  try {
    const access = await getAuthorizedPost(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const discussionId = getParam(req, 'discussionId');
    if (!Types.ObjectId.isValid(discussionId)) {
      return res.status(404).json({ message: 'Discussion not found.' });
    }

    const root = await PostDiscussion.findOne({
      _id: discussionId,
      post: access.post._id,
      author: new Types.ObjectId(access.userId),
    }).select('_id');

    if (!root) {
      return res.status(404).json({
        message: 'Discussion not found or you are not its author.',
      });
    }

    const allItems = await PostDiscussion.find({
      post: access.post._id,
    }).select('_id parentDiscussion').lean();

    const descendants = new Set<string>([root._id.toString()]);
    let changed = true;

    while (changed) {
      changed = false;

      for (const item of allItems) {
        const id = item._id.toString();
        const parentId = item.parentDiscussion?.toString?.() || '';

        if (parentId && descendants.has(parentId) && !descendants.has(id)) {
          descendants.add(id);
          changed = true;
        }
      }
    }

    await PostDiscussion.deleteMany({
      _id: { $in: [...descendants].map((id) => new Types.ObjectId(id)) },
      post: access.post._id,
    });

    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('deletePostDiscussion error:', error);
    return res.status(500).json({ message: 'Unable to delete discussion.' });
  }
}
