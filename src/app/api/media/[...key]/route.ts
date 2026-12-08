import { NextResponse, type NextRequest } from "next/server";
import { getMediaCachePolicy, type MediaCachePolicy } from "@/modules/media/service";
import { getObject } from "@/shared/integrations/s3/storage";

/**
 * Proxy de leitura para mídia em bucket S3 privado.
 * O banco continua guardando apenas storageKey; getPublicUrl() aponta para cá.
 *
 * Usa GetObject via SDK (não fetch de URL pré-assinada): no runtime do Railway
 * o fetch outbound da URL assinada vinha falhando com 403 mesmo com o objeto ok.
 */

const CACHE_CONTROL_BY_POLICY: Record<MediaCachePolicy, string> = {
  "public-photo": "public, max-age=31536000, s-maxage=31536000, immutable",
  "public-asset": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
  private: "private, max-age=300, stale-while-revalidate=3600",
};

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ key?: string[] }> },
) {
  const { key: segments } = await context.params;
  const key = segments?.join("/") ?? "";

  if (!isSafeStorageKey(key)) {
    return NextResponse.json({ error: "invalid_media_path" }, { status: 400 });
  }

  try {
    const [cachePolicy, object] = await Promise.all([getMediaCachePolicy(key), getObject(key)]);

    const headers = new Headers();
    if (object.contentType) headers.set("content-type", object.contentType);
    if (object.contentLength != null) headers.set("content-length", String(object.contentLength));
    if (object.etag) headers.set("etag", object.etag);
    if (object.lastModified) headers.set("last-modified", object.lastModified.toUTCString());
    if (object.acceptRanges) headers.set("accept-ranges", object.acceptRanges);
    headers.set("cache-control", CACHE_CONTROL_BY_POLICY[cachePolicy]);

    return new Response(object.body.transformToWebStream(), {
      status: 200,
      headers,
    });
  } catch (error) {
    const status = getS3HttpStatus(error);
    console.error("[media] fetch failed", {
      key,
      status,
      name: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : String(error),
    });

    return NextResponse.json(
      { error: status === 404 ? "media_not_found" : "media_fetch_failed" },
      { status: status ?? 502, headers: { "cache-control": "no-store" } },
    );
  }
}

function isSafeStorageKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("..") || key.includes("\\")) return false;

  return ["contests/", "partners/", "blog/"].some((prefix) => key.startsWith(prefix));
}

function getS3HttpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata;
  return metadata?.httpStatusCode ?? null;
}
