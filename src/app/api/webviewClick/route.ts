export const runtime = "nodejs";

function response() {
  return new Response(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

export async function GET() {
  return response();
}

export async function POST() {
  return response();
}

export async function OPTIONS() {
  return response();
}

