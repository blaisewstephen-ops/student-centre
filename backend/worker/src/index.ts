import { DurableObject } from "cloudflare:workers";
import { handleAsNodeRequest } from "cloudflare:node";
import http from "node:http";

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
export class StudentCentreApi extends DurableObject<Env> {
  private initializationPromise?: Promise<void>;

  private initializeExpress(): Promise<void> {
    if (!this.initializationPromise) {
      this.initializationPromise = (async () => {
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
          httpServer.once("error", reject);
          httpServer.listen(3000, () => resolve());
        });
      })().catch((error) => {
        this.initializationPromise = undefined;
        throw error;
      });
    }

    return this.initializationPromise;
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
      const id = env.STUDENT_CENTRE_API.idFromName(
        "student-centre-api"
      );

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
