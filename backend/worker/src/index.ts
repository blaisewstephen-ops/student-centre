export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      if (request.method !== "GET") {
        return new Response(
          JSON.stringify({
            status: "method_not_allowed",
            allowed: ["GET"]
          }),
          {
            status: 405,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "cache-control": "no-store",
              "allow": "GET"
            }
          }
        );
      }

      return new Response(
        JSON.stringify({
          status: "ok",
          service: "student-centre-worker-preview",
          migration: "isolated-health-foundation"
        }),
        {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store"
          }
        }
      );
    }

    return new Response(
      JSON.stringify({ message: "Not found" }),
      {
        status: 404,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store"
        }
      }
    );
  }
};
