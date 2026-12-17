import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import {
  getMyElectionContext,
  getElectionDetails,
  createElection,
  registerForElection,
  requestElectionCampaign,
  cancelElectionCampaign,
  voteInElection,
} from '../controllers/election.controller';

const router = Router();

router.use(requireAuth);

router.get('/context', getMyElectionContext);
router.post('/', createElection);
router.get('/:electionId', getElectionDetails);
router.post('/:electionId/register', registerForElection);
router.post('/:electionId/campaign', requestElectionCampaign);
router.post('/:electionId/campaign/cancel', cancelElectionCampaign);
router.post('/:electionId/vote', voteInElection);

export default router;
