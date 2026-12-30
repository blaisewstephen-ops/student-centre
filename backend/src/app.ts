import shareRoutes from './routes/share.routes';
import authActionRoutes from './routes/auth-action.routes';
import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import authRoutes from './routes/auth.routes';
import academicProfileRoutes from './routes/academic-profile.routes';
import academicCalendarRoutes from './routes/academic-calendar.routes';
import academicCatalogueRoutes from './routes/academic-catalogue.routes';
import userRoutes from './routes/user.routes';
import conversationRoutes from './routes/conversation.routes';
import focusRoutes from './routes/focus.routes';
import messageRoutes from './routes/message.routes';
import notificationRoutes from './routes/notification.routes';
import electionRoutes from './routes/election.routes';
import postRoutes from './routes/post.routes';
import resourceRoutes from './routes/resource.routes';
import eventRoutes from './routes/event.routes';
import callRoutes from './routes/call.routes';
import adminRoutes from './routes/admin.routes';
import mfaRoutes from './routes/mfa.routes';
import appReleaseRoutes from './routes/app-release.routes';
import { errorHandler } from './middleware/error.middleware';

const app: Application = express();

// Workers bridge has no socket address: derive the client IP from Cloudflare's header.
app.set('trust proxy', 1);
app.use((req, _res, next) => {
  const ip = req.headers['cf-connecting-ip'] || req.headers['x-real-ip'];
  if (ip) req.headers['x-forwarded-for'] = String(ip);
  next();
});

// Configure Helmet to allow cross-origin image loading in React Native
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));


if (process.env.NODE_ENV !== 'production') {
  app.use(morgan('dev'));
}

app.use(shareRoutes);
app.use(authActionRoutes);

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api/auth', authRoutes);
app.use('/api/academic-profile', academicProfileRoutes);
app.use('/api/academic-calendar', academicCalendarRoutes);
app.use('/api/academic-catalogue', academicCatalogueRoutes);
app.use('/api/users', userRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/focus', focusRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/elections', electionRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/schedule', eventRoutes);
app.use('/api/calls', callRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/mfa', mfaRoutes);
app.use(appReleaseRoutes);

// Google Search Console ownership file: keep it, or verification is lost.
app.get('/google2ef874c137e5d841.html', (_req, res) => {
  res.type('text/html').send('google-site-verification: google2ef874c137e5d841.html');
});

app.use(errorHandler);

export default app;
