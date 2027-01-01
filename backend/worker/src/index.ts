import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import http from "node:http";

// Bump the suffix to force a fresh Durable Object instance on the next deploy.
const DO_INSTANCE_NAME = "student-centre-api-v11";

interface Env {
  STUDENT_CENTRE_API: DurableObjectNamespace<StudentCentreApi>;
}


function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders
    }
  });
}

/**
 * Owns the Express application and MongoDB connection.
 * All database-backed API requests execute inside this object.
 */
const g = globalThis as any;

export class StudentCentreApi extends DurableObject<Env> {

  private initializeExpress(): Promise<void> {
    if (!g.__scApiInit) {
      g.__scApiInit = (async () => {
        const [appModule, dbModule, socketLib, socketInit] = await Promise.all([
          import("../../src/app"),
          import("../../src/config/db"),
          import("socket.io"),
          import("../../src/sockets")
        ]);

        await dbModule.connectDB();

        const app = appModule.default;
        const httpServer = http.createServer(app);
        const io = new socketLib.Server(httpServer, {
          transports: ["polling"],
          cors: { origin: "*", methods: ["GET", "POST"] }
        });

        app.set("io", io);
        socketInit.initSockets(io);

        await new Promise<void>((resolve, reject) => {
          const reuse = (error: any) => {
            if (String(error?.code || error?.message || "").includes("EADDRINUSE")) {
              console.warn("[StudentCentreApi] Port 3000 already in use; reusing the earlier server.");
              if (g.__scIo) app.set("io", g.__scIo);
              resolve();
              return true;
            }
            return false;
          };
          httpServer.once("error", (error) => {
            if (!reuse(error)) reject(error);
          });
          try {
            httpServer.listen(3000, () => {
              g.__scIo = io;
              resolve();
            });
          } catch (error) {
            if (!reuse(error)) reject(error);
          }
        });
      })().catch((error) => {
        g.__scApiInit = undefined;
        throw error;
      });
    }

    return g.__scApiInit;
  }

  private jobsRunning = false;

  async runJobs(): Promise<void> {
    if (this.jobsRunning) return;
    this.jobsRunning = true;
    const startedAt = Date.now();

    try {
      await this.initializeExpress();

      const [reminders, elections, calls, calendar, campaigns, reconciliation, cleanup, accountDeletion, nudges, leadership] =
        await Promise.all([
          import("../../src/workers/event-reminder.worker"),
          import("../../src/workers/election-deadline.worker"),
          import("../../src/workers/call-invitation-expiry.worker"),
          import("../../src/workers/academic-calendar-lifecycle.worker"),
          import("../../src/workers/academic-campaign-delivery.worker"),
          import("../../src/workers/academic-campaign-reconciliation.worker"),
          import("../../src/workers/message-attachment-cleanup.worker"),
          import("../../src/workers/account-deletion.worker"),
          import("../../src/workers/academic-calendar-nudge.worker"),
          import("../../src/workers/leadership-expiry.worker")
        ]);

      const run = async (name: string, task: () => Promise<unknown>) => {
        try {
          await task();
        } catch (error) {
          console.error(
            `[Jobs] ${name} failed:`,
            error instanceof Error ? error.message : String(error)
          );
        }
      };

      await run("event-reminders", async () => {
        for (let i = 0; i < 50; i++) {
          if (!(await reminders.processOneDueReminder())) break;
        }
      });
      await run("ended-events", () => reminders.processDueEndedEvents());
      await run("ended-pushes", () => reminders.processPendingEndedPushes());
      await run("timetable-event-sync", () => reminders.processPendingTimetableEventSyncs());
      await run("election-deadlines", () => elections.runElectionDeadlineSweep());
      await run("call-invitation-expiry", () => calls.runCallInvitationExpirySweep());
      await run("calendar-transitions", () => calendar.processAcademicCalendarTransitions());
      await run("campaign-delivery", () => campaigns.processDueAcademicCampaigns());
      await run("attachment-cleanup", () => cleanup.processMessageAttachmentCleanup());
      await run("account-deletion", () => accountDeletion.processAccountDeletions());

      // Every ten minutes (at minute 3, 13, 23...), end leadership terms whose semester has finished.
      if (new Date().getUTCMinutes() % 10 === 3) {
        await run("leadership-expiry", () => leadership.processLeadershipExpiry());
      }

      // Once an hour, at minute 15 (the reconciliation job uses minutes ending in 0).
      if (new Date().getUTCMinutes() === 15) {
        await run("calendar-nudges", () => nudges.processAcademicCalendarNudges());
      }

      if (new Date().getUTCMinutes() % 10 === 0) {
        await run("campaign-reconciliation", () =>
          reconciliation.reconcileAcademicCalendarHistory()
        );
      }

      console.log(`[Jobs] tick complete in ${Date.now() - startedAt}ms`);
    } catch (error) {
      console.error(
        "[Jobs] tick aborted:",
        error instanceof Error ? error.message : String(error)
      );
    } finally {
      this.jobsRunning = false;
    }
  }

  async fetch(request: Request): Promise<Response> {
    let failurePhase = "express-initialization";

    try {
      await this.initializeExpress();
      failurePhase = "http-bridge-request";
      return await handleAsNodeRequest(3000, request);
    } catch (error) {
      const details = error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            stack: error.stack
          }
        : { message: String(error) };

      console.error("[StudentCentreApi] Request failed:", {
        phase: failurePhase,
        method: request.method,
        path: new URL(request.url).pathname,
        ...details
      });

      return jsonResponse(
        { message: "API temporarily unavailable." },
        503
      );
    }
  }
}

export default {
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const id = env.STUDENT_CENTRE_API.idFromName(DO_INSTANCE_NAME);
    ctx.waitUntil(env.STUDENT_CENTRE_API.get(id).runJobs());
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Preserve the deployed health-check response.
    if (url.pathname === "/health") {
      if (request.method !== "GET") {
        return jsonResponse(
          {
            status: "method_not_allowed",
            allowed: ["GET"]
          },
          405,
          { allow: "GET" }
        );
      }

      return jsonResponse({
        status: "ok",
        service: "student-centre-worker-preview",
        migration: "isolated-health-foundation"
      }, 200);
    }

    try {
      const id = env.STUDENT_CENTRE_API.idFromName(DO_INSTANCE_NAME);

      const api = env.STUDENT_CENTRE_API.get(id);
      return await api.fetch(request);
    } catch (error) {
      console.error(
        "[Worker] API forwarding failed:",
        error instanceof Error ? error.message : "Unknown error"
      );

      return jsonResponse(
        { message: "API temporarily unavailable." },
        503
      );
    }
  }
};
