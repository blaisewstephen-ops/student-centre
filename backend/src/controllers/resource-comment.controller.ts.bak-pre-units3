import { Request, Response } from 'express';
import { Types } from 'mongoose';

import { AcademicProfile } from '../models/AcademicProfile';
import { Resource } from '../models/Resource';
import { ResourceComment } from '../models/ResourceComment';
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

async function getAuthorizedResource(req: Request) {
  const userId = req.user?.userId;
  const resourceId = getParam(req, 'resourceId');

  if (!userId || !Types.ObjectId.isValid(userId)) {
    return { error: 'AUTH' as const };
  }

  if (!Types.ObjectId.isValid(resourceId)) {
    return { error: 'NOT_FOUND' as const };
  }

  const resource = await Resource.findOne({
    _id: resourceId,
    status: 'ready',
  }).select('_id institution institutionKey courseUnit courseUnitKey');

  if (!resource) return { error: 'NOT_FOUND' as const };

  const profile = await AcademicProfile.findOne({ user: userId })
    .select('institution mainUnits commonUnits otherUnits');

  if (!profile || !profile.institution?.trim()) {
    return { error: 'FORBIDDEN' as const };
  }

  const ownedUnit = matchOwnedCourseUnit(
    getProfileUnits(profile),
    resource.courseUnit
  );

  const institutionKey = profile.institution.trim().toLocaleLowerCase();

  if (
    !ownedUnit ||
    institutionKey !== resource.institutionKey ||
    normalizeCourseUnitKey(ownedUnit) !== resource.courseUnitKey
  ) {
    return { error: 'FORBIDDEN' as const };
  }

  return { resource, userId };
}

function sendAuthorizationError(
  res: Response,
  result: { error?: 'AUTH' | 'NOT_FOUND' | 'FORBIDDEN' }
): boolean {
  if (!result.error) return false;

  if (result.error === 'AUTH') {
    res.status(401).json({ message: 'Authentication required.' });
  } else if (result.error === 'FORBIDDEN') {
    res.status(403).json({ message: 'You cannot access comments for this resource.' });
  } else {
    res.status(404).json({ message: 'Resource not found.' });
  }

  return true;
}

function commentDto(comment: any) {
  const author =
    comment.author && typeof comment.author === 'object'
      ? comment.author
      : null;

  return {
    id: comment._id.toString(),
    resourceId: comment.resource?.toString?.() || '',
    author: author?.displayName || 'Student',
    authorId: author?._id?.toString?.() || comment.author?.toString?.() || '',
    username: author?.username || '',
    avatar: author?.avatarUrl || '',
    text: comment.text,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
    replies: [],
  };
}

function buildCommentTree(comments: any[]) {
  const nodes = new Map<string, any>();

  for (const comment of comments) {
    const node = commentDto(comment);
    nodes.set(node.id, node);
  }

  const roots: any[] = [];

  for (const comment of comments) {
    const id = comment._id.toString();
    const node = nodes.get(id);
    const parentId = comment.parentComment?.toString?.() || '';

    if (parentId && nodes.has(parentId)) {
      nodes.get(parentId).replies.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

export async function getResourceComments(req: Request, res: Response) {
  try {
    const access = await getAuthorizedResource(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const comments = await ResourceComment.find({
      resource: access.resource._id,
    })
      .populate('author', AUTHOR_FIELDS)
      .sort({ createdAt: 1, _id: 1 })
      .lean();

    return res.status(200).json({
      comments: buildCommentTree(comments),
    });
  } catch (error) {
    console.error('getResourceComments error:', error);
    return res.status(500).json({ message: 'Unable to load resource comments.' });
  }
}

export async function createResourceComment(req: Request, res: Response) {
  try {
    const access = await getAuthorizedResource(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text || text.length > 2000) {
      return res.status(400).json({
        message: 'Comment must contain between 1 and 2000 characters.',
      });
    }

    let parentComment: Types.ObjectId | null = null;
    const parentId = req.body?.parentCommentId;

    if (parentId !== undefined && parentId !== null && parentId !== '') {
      if (typeof parentId !== 'string' || !Types.ObjectId.isValid(parentId)) {
        return res.status(400).json({ message: 'Invalid parent comment.' });
      }

      const parent = await ResourceComment.findOne({
        _id: parentId,
        resource: access.resource._id,
      }).select('_id');

      if (!parent) {
        return res.status(404).json({ message: 'Parent comment not found.' });
      }

      parentComment = parent._id;
    }

    const comment = await ResourceComment.create({
      resource: access.resource._id,
      institutionKey: access.resource.institutionKey,
      courseUnitKey: access.resource.courseUnitKey,
      author: new Types.ObjectId(access.userId),
      parentComment,
      text,
    });

    await comment.populate('author', AUTHOR_FIELDS);

    return res.status(201).json({ comment: commentDto(comment) });
  } catch (error) {
    console.error('createResourceComment error:', error);
    return res.status(500).json({ message: 'Unable to create comment.' });
  }
}

export async function updateResourceComment(req: Request, res: Response) {
  try {
    const access = await getAuthorizedResource(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const commentId = getParam(req, 'commentId');
    if (!Types.ObjectId.isValid(commentId)) {
      return res.status(404).json({ message: 'Comment not found.' });
    }

    const text = typeof req.body?.text === 'string'
      ? req.body.text.trim()
      : '';

    if (!text || text.length > 2000) {
      return res.status(400).json({
        message: 'Comment must contain between 1 and 2000 characters.',
      });
    }

    const comment = await ResourceComment.findOneAndUpdate(
      {
        _id: commentId,
        resource: access.resource._id,
        author: new Types.ObjectId(access.userId),
      },
      { $set: { text } },
      { new: true, runValidators: true }
    ).populate('author', AUTHOR_FIELDS);

    if (!comment) {
      return res.status(404).json({
        message: 'Comment not found or you are not its author.',
      });
    }

    return res.status(200).json({ comment: commentDto(comment) });
  } catch (error) {
    console.error('updateResourceComment error:', error);
    return res.status(500).json({ message: 'Unable to update comment.' });
  }
}

export async function deleteResourceComment(req: Request, res: Response) {
  try {
    const access = await getAuthorizedResource(req);
    if ('error' in access) {
      sendAuthorizationError(res, access);
      return;
    }

    const commentId = getParam(req, 'commentId');
    if (!Types.ObjectId.isValid(commentId)) {
      return res.status(404).json({ message: 'Comment not found.' });
    }

    const root = await ResourceComment.findOne({
      _id: commentId,
      resource: access.resource._id,
      author: new Types.ObjectId(access.userId),
    }).select('_id');

    if (!root) {
      return res.status(404).json({
        message: 'Comment not found or you are not its author.',
      });
    }

    // Collect the entire reply subtree before deleting it.
    const allComments = await ResourceComment.find({
      resource: access.resource._id,
    }).select('_id parentComment').lean();

    const descendants = new Set<string>([root._id.toString()]);
    let changed = true;

    while (changed) {
      changed = false;

      for (const item of allComments) {
        const id = item._id.toString();
        const parentId = item.parentComment?.toString?.() || '';

        if (parentId && descendants.has(parentId) && !descendants.has(id)) {
          descendants.add(id);
          changed = true;
        }
      }
    }

    await ResourceComment.deleteMany({
      _id: { $in: [...descendants].map((id) => new Types.ObjectId(id)) },
      resource: access.resource._id,
    });

    return res.status(200).json({ message: 'Comment deleted.' });
  } catch (error) {
    console.error('deleteResourceComment error:', error);
    return res.status(500).json({ message: 'Unable to delete comment.' });
  }
}
