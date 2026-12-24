import { orgHandler } from "@/lib/auth/handler";
import { cancelUpload } from "@/lib/commerce/file-uploads";

/** `DELETE /api/digital-assets/uploads/:id` (D62) — gives up on an upload and hands its allowance back. */
export const DELETE = orgHandler(
  async (_req, { params, session }) => {
    await cancelUpload(session, (await params).id);
    return new Response(null, { status: 204 });
  },
  { permission: "catalog.write" },
);
