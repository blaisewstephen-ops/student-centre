import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware';
import { receiveEventThumbnail } from '../middleware/event-upload.middleware';
import { uploadEventThumbnail } from '../controllers/event-upload.controller';
import {
  listEvents,
  getEventById,
  listScheduleConsultants,
  listEventInvitees,
  hideInvitedEvent,
  createEvent,
  updateEvent,
  deleteEvent,
  listTimetables,
  createTimetable,
  updateTimetable,
  deleteTimetable,
  createEventConferenceToken,
} from '../controllers/event.controller';

const router = Router();

router.use(requireAuth);

// Events
router.post('/events/thumbnail', receiveEventThumbnail, uploadEventThumbnail);
router.get('/consultants', listScheduleConsultants);
router.get('/invitees', listEventInvitees);
router.get('/events', listEvents);
router.get('/events/:eventId', getEventById);
router.post('/events/:eventId/conference-token', createEventConferenceToken);
router.post('/events/:eventId/hide', hideInvitedEvent);
router.post('/events', createEvent);
router.patch('/events/:eventId', updateEvent);
router.delete('/events/:eventId', deleteEvent);

// Timetables
router.get('/timetables', listTimetables);
router.post('/timetables', createTimetable);
router.patch('/timetables/:timetableId', updateTimetable);
router.delete('/timetables/:timetableId', deleteTimetable);

export default router;
