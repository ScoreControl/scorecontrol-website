import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/auth/http";
import { getReviewBlob } from "@/lib/review/service";

type Ctx = { params: Promise<{ token: string; sha256: string }> };

export async function GET(_request: NextRequest, { params }: Ctx) {
  try {
    const { token, sha256 } = await params;
    const { bytes, contentType } = await getReviewBlob(token, sha256);
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
