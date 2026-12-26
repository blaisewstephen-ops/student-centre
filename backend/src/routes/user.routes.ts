import { Router } from 'express';
import { getUserProfile, updateOwnProfile, updateOwnProfileDetails, searchUsers, getUserDirectory, getMyPeers, getMyPeerRequests, requestPeer, cancelPeerRequest, acceptPeerRequest, rejectPeerRequest, getMuteStatus, muteUser, unmuteUser, registerPushToken, unregisterPushToken } from '../controllers/user.controller';
import { requireAuth } from '../middleware/auth.middleware';
import {
  getDeletionStatus,
  requestDeletion,
  withdrawDeletion,
} from '../controllers/account-deletion.controller';
import {
  createProfileImageUploadUrl,
  completeProfileImageUpload,
  getProfileImage,
  deleteOwnProfileImage,
} from '../controllers/profile-media.controller';

const router = Router();

router.get('/directory', requireAuth, getUserDirectory);
router.get('/me/deletion', requireAuth, getDeletionStatus);
router.post('/me/deletion', requireAuth, requestDeletion);
router.delete('/me/deletion', requireAuth, withdrawDeletion);
router.post('/push-token', requireAuth, registerPushToken);
router.delete('/push-token', requireAuth, unregisterPushToken);
router.get('/mute/:userId', requireAuth, getMuteStatus);
router.post('/mute/:userId', requireAuth, muteUser);
router.delete('/mute/:userId', requireAuth, unmuteUser);
router.get('/search', requireAuth, searchUsers);
router.get('/peers', requireAuth, getMyPeers);
router.get('/peers/requests', requireAuth, getMyPeerRequests);
router.post('/peers/requests/:userId/accept', requireAuth, acceptPeerRequest);
router.post('/peers/requests/:userId/reject', requireAuth, rejectPeerRequest);
router.post('/peers/:userId', requireAuth, requestPeer);
router.delete('/peers/:userId', requireAuth, cancelPeerRequest);
router.get('/media/:userId/:type', requireAuth, getProfileImage);
router.post('/me/image-upload-url', requireAuth, createProfileImageUploadUrl);
router.post('/me/image-upload-complete', requireAuth, completeProfileImageUpload);
router.delete('/me/image/:type', requireAuth, deleteOwnProfileImage);

router.get('/:userId', requireAuth, getUserProfile);
router.patch('/me/profile-details', requireAuth, updateOwnProfileDetails);
router.patch('/me', requireAuth, updateOwnProfile);

export default router;