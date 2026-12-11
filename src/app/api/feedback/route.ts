import type { NextRequest } from "next/server";
import { handleSubmitFeedback } from "@/lib/feedback/route";

export const POST = (request: NextRequest) => handleSubmitFeedback(request);
