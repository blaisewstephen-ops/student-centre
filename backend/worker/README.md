# Student Centre Cloudflare Worker Migration

This directory contains an isolated Cloudflare Worker migration entrypoint.

## Initial scope

- GET /health: migration-preview health check.
- Other paths: return 404.
- Non-GET requests to /health: return 405.

## Safety boundaries

- This Worker does not import the existing Express application.
- It does not connect to MongoDB or Firebase.
- It does not access R2, Cloudinary, Resend, or production services.
- It does not replace the existing backend.
- It is not a production API or a feature-complete migration.

Future migration work must preserve existing authentication, authorization,
database behaviour, uploads, messaging, notifications, and scheduled jobs.
