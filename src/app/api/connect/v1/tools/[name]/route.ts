import { handleTool } from "@/lib/connect/dispatch";

export const runtime = "edge";
export const dynamic = "force-dynamic";

type Ctx = { params: { name: string } };

export const GET = (req: Request, { params }: Ctx) => handleTool(req, params.name);
export const POST = (req: Request, { params }: Ctx) => handleTool(req, params.name);
