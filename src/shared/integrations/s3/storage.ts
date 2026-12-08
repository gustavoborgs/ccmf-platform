import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/shared/env";

/**
 * Camada de storage (S3 ou compatível). Spec: docs/integrations/s3.md
 * Regras:
 * - O banco guarda apenas a `storageKey`, nunca URLs completas.
 * - Uploads da UI usam presigned URL; scripts administrativos podem enviar direto.
 */
let client: S3Client | null = null;

function s3(): S3Client {
  client ??= new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: Boolean(env.S3_ENDPOINT),
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });
  return client;
}

const PRESIGN_EXPIRES_SECONDS = 60 * 5;
const PRESIGN_READ_EXPIRES_SECONDS = 60;

export function buildPhotoKey(params: {
  contestYear: number;
  registrationId: string;
  fileName: string;
}): string {
  const ext = params.fileName.split(".").pop()?.toLowerCase() ?? "jpg";
  return `contests/${params.contestYear}/registrations/${params.registrationId}/${crypto.randomUUID()}.${ext}`;
}

export function buildContestFrameKey(contestYear: number): string {
  return `contests/${contestYear}/frame.png`;
}

export function buildBlogCoverKey(postId: string, fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "jpg";
  return `blog/${postId}/cover.${ext}`;
}

export function buildPartnerLogoKey(partnerId: string, fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "jpg";
  return `partners/${partnerId}/logo.${ext}`;
}

export async function createPresignedUploadUrl(key: string, contentType: string) {
  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
    ContentType: contentType,
  });
  const uploadUrl = await getSignedUrl(s3(), command, { expiresIn: PRESIGN_EXPIRES_SECONDS });
  return { uploadUrl, key };
}

export async function uploadObject(key: string, body: Uint8Array, contentType: string) {
  const command = new PutObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  });

  await s3().send(command);
  return { key };
}

export async function createPresignedReadUrl(key: string) {
  const command = new GetObjectCommand({
    Bucket: env.S3_BUCKET,
    Key: key,
  });
  const url = await getSignedUrl(s3(), command, { expiresIn: PRESIGN_READ_EXPIRES_SECONDS });
  return { url, key };
}

/**
 * Leitura server-side via SDK (SigV4 no header).
 * Preferir isto no proxy `/api/media` — fetch de URL pré-assinada a partir do
 * runtime do Railway tem retornado 403 mesmo com objeto existente.
 */
export async function getObject(key: string) {
  const response = await s3().send(
    new GetObjectCommand({
      Bucket: env.S3_BUCKET,
      Key: key,
    }),
  );

  if (!response.Body) {
    throw new Error(`S3 object body missing for key: ${key}`);
  }

  return {
    key,
    body: response.Body,
    contentType: response.ContentType ?? null,
    contentLength: response.ContentLength ?? null,
    etag: response.ETag ?? null,
    lastModified: response.LastModified ?? null,
    acceptRanges: response.AcceptRanges ?? null,
  };
}

export function getPublicUrl(key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `/api/media/${encodedKey}`;
}

export async function deleteObject(key: string) {
  await s3().send(new DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
}
