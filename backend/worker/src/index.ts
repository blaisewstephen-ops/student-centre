import { DurableObject } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";

interface Env {
  STUDENT_CENTRE_API: DurableObjectNamespace<StudentCentreApi>;
}

type ExpressFetchHandler = (
  request: Request
) => Promise<Response>;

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
  private handlerPromise?: Promise<ExpressFetchHandler>;

  private getExpressHandler(): Promise<ExpressFetchHandler> {
    if (!this.handlerPromise) {
      this.handlerPromise = (async () => {
        const [appModule, dbModule] = await Promise.all([
          import("../../src/app"),
          import("../../src/config/db")
        ]);

        await dbModule.connectDB();

        const server = appModule.default.listen(3000);

        return httpServerHandler(server) as ExpressFetchHandler;
      })().catch((error) => {
        this.handlerPromise = undefined;
        throw error;
      });
    }

    return this.handlerPromise;
  }

  async fetch(request: Request): Promise<Response> {
    try {
      const handler = await this.getExpressHandler();
      return await handler(request);
    } catch (error) {
      console.error(
        "[StudentCentreApi] Initialization or request failed:",
        error instanceof Error ? error.message : "Unknown error"
      );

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
