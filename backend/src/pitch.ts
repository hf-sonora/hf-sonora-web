import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Resource } from "sst";

export const MAX_PER_BROWSER = 3; // lo que pidió Eddy: 3 envíos por navegador, por evento
const MAX_PER_IP = 10; // red de seguridad por si alguien borra su navegador una y otra vez
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const PENDING_TTL_MS = 30 * 60 * 1000; // un PDF que no se terminó de subir deja de contar a los 30 min

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});

type Body = Record<string, unknown>;

const json = (statusCode: number, body: unknown): APIGatewayProxyResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const fail = (statusCode: number, error: string, code?: string) =>
  json(statusCode, { error, code });

function parse(event: APIGatewayProxyEventV2): Body | null {
  try {
    const raw = event.isBase64Encoded
      ? Buffer.from(event.body ?? "", "base64").toString()
      : event.body;
    const body = JSON.parse(raw ?? "");
    return body && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9-]{1,60}$/;

function validLink(v: string): string | null {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Cuenta envíos "vivos" de una llave (navegador o IP) para un evento. */
async function count(pk: string, evento: string, now: number) {
  const res = await db.send(
    new QueryCommand({
      TableName: Resource.Pitches.name,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :sk)",
      ExpressionAttributeValues: { ":pk": pk, ":sk": `PITCH#${evento}#` },
      ProjectionExpression: "#s, createdAt",
      ExpressionAttributeNames: { "#s": "status" },
    }),
  );
  return (res.Items ?? []).filter(
    (i) => i.status !== "pending" || now - Date.parse(i.createdAt) < PENDING_TTL_MS,
  ).length;
}

/** POST /pitch: guarda un link, o reserva un PDF y regresa el presigned POST para subirlo a S3. */
export async function create(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const body = parse(event);
  if (!body) return fail(400, "No pudimos leer tu envío.");

  const browserId = str(body.browserId, 36);
  const evento = str(body.evento, 60);
  const nombre = str(body.nombre, 80);
  const startup = str(body.startup, 80);
  const contacto = str(body.contacto, 120);
  const descripcion = str(body.descripcion, 280);
  const tipo = body.tipo === "pdf" ? "pdf" : body.tipo === "link" ? "link" : "";
  const size = typeof body.size === "number" ? body.size : 0;

  if (!UUID.test(browserId) || !SLUG.test(evento) || !tipo) return fail(400, "Envío inválido.");
  if (!nombre || !startup || contacto.length < 3) {
    return fail(400, "Falta tu nombre, tu startup o cómo contactarte.");
  }

  let link = "";
  if (tipo === "link") {
    link = validLink(str(body.link, 500)) ?? "";
    if (!link) return fail(400, "Ese link no parece válido. Debe empezar con https://");
  } else if (size <= 0 || size > MAX_BYTES) {
    return fail(400, "El PDF debe pesar menos de 10 MB.", "too_big");
  }

  const now = Date.now();
  const ipHash = createHash("sha256")
    .update(`hf-sonora:${event.requestContext.http.sourceIp}`)
    .digest("hex")
    .slice(0, 32);

  const [byBrowser, byIp] = await Promise.all([
    count(`BROWSER#${browserId}`, evento, now),
    count(`IP#${ipHash}`, evento, now),
  ]);
  if (byBrowser >= MAX_PER_BROWSER || byIp >= MAX_PER_IP) {
    return fail(429, "Ya mandaste 3 pitches para este meetup. ¡Nos vemos ahí!", "limit");
  }

  const id = randomUUID();
  const createdAt = new Date(now).toISOString();
  const sk = `PITCH#${evento}#${createdAt}#${id}`;
  const fileKey = tipo === "pdf" ? `pitches/${evento}/${id}.pdf` : undefined;
  const status = tipo === "pdf" ? "pending" : "received";

  await db.send(
    new PutCommand({
      TableName: Resource.Pitches.name,
      Item: {
        PK: `BROWSER#${browserId}`,
        SK: sk,
        GSI1PK: `EVENTO#${evento}`,
        GSI1SK: `${createdAt}#${id}`,
        id,
        evento,
        createdAt,
        nombre,
        startup,
        contacto,
        descripcion,
        tipo,
        link: link || undefined,
        fileKey,
        status,
        ipHash,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    }),
  );
  // Registro aparte por IP (solo para el límite; se borra solo a los 90 días).
  await db.send(
    new PutCommand({
      TableName: Resource.Pitches.name,
      Item: {
        PK: `IP#${ipHash}`,
        SK: sk,
        createdAt,
        status,
        expiresAt: Math.floor(now / 1000) + 90 * 24 * 3600,
      },
    }),
  );

  const remaining = MAX_PER_BROWSER - byBrowser - 1;
  if (tipo === "link") return json(201, { id, status, remaining });

  const upload = await createPresignedPost(s3, {
    Bucket: Resource.PitchFiles.name,
    Key: fileKey!,
    Conditions: [
      ["content-length-range", 1, MAX_BYTES],
      ["eq", "$Content-Type", "application/pdf"],
    ],
    Fields: { "Content-Type": "application/pdf" },
    Expires: 600,
  });
  return json(201, { id, ref: sk, status, remaining, upload });
}

/** POST /pitch/confirm: después de subir el PDF, revisa que sí esté en S3 y que sea un PDF. */
export async function confirm(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const body = parse(event);
  const browserId = str(body?.browserId, 36);
  const ref = str(body?.ref, 200);
  if (!UUID.test(browserId) || !ref.startsWith("PITCH#")) return fail(400, "Envío inválido.");

  const key = { PK: `BROWSER#${browserId}`, SK: ref };
  const { Item } = await db.send(new GetCommand({ TableName: Resource.Pitches.name, Key: key }));
  if (!Item || Item.tipo !== "pdf") return fail(404, "No encontramos tu envío.");
  if (Item.status === "received") return json(200, { id: Item.id, status: "received" });

  try {
    const head = await s3.send(
      new HeadObjectCommand({ Bucket: Resource.PitchFiles.name, Key: Item.fileKey }),
    );
    if (!head.ContentLength || head.ContentLength > MAX_BYTES) throw new Error("size");
    const first = await s3.send(
      new GetObjectCommand({
        Bucket: Resource.PitchFiles.name,
        Key: Item.fileKey,
        Range: "bytes=0-4",
      }),
    );
    const magic = await first.Body?.transformToString();
    if (magic !== "%PDF-") return fail(400, "Ese archivo no parece un PDF.", "not_pdf");
  } catch {
    return fail(400, "No nos llegó tu PDF. Intenta de nuevo.", "missing");
  }

  const update = (pk: string) =>
    db.send(
      new UpdateCommand({
        TableName: Resource.Pitches.name,
        Key: { PK: pk, SK: ref },
        UpdateExpression: "SET #s = :r",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":r": "received" },
      }),
    );
  await Promise.all([update(key.PK), update(`IP#${Item.ipHash}`)]);
  return json(200, { id: Item.id, status: "received" });
}

/** GET /pitches?evento=…: lista para presentar en "Pitch time". Requiere la llave de admin. */
export async function list(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  const key = event.headers["x-admin-key"] ?? "";
  const expected = Resource.AdminKey.value;
  if (key.length !== expected.length || !timingSafeEqual(Buffer.from(key), Buffer.from(expected))) {
    return fail(401, "Llave incorrecta.");
  }
  const evento = str(event.queryStringParameters?.evento, 60);
  if (!SLUG.test(evento)) return fail(400, "Falta el evento.");

  const items: Record<string, any>[] = [];
  let start: Record<string, any> | undefined;
  do {
    const res = await db.send(
      new QueryCommand({
        TableName: Resource.Pitches.name,
        IndexName: "GSI1",
        KeyConditionExpression: "GSI1PK = :e",
        ExpressionAttributeValues: { ":e": `EVENTO#${evento}` },
        ExclusiveStartKey: start,
      }),
    );
    items.push(...(res.Items ?? []));
    start = res.LastEvaluatedKey;
  } while (start);

  const pitches = await Promise.all(
    items
      .filter((i) => i.status === "received")
      .map(async (p) => ({
        id: p.id,
        createdAt: p.createdAt,
        nombre: p.nombre,
        startup: p.startup,
        contacto: p.contacto,
        descripcion: p.descripcion,
        tipo: p.tipo,
        url:
          p.tipo === "pdf"
            ? await getSignedUrl(
                s3,
                new GetObjectCommand({ Bucket: Resource.PitchFiles.name, Key: p.fileKey }),
                { expiresIn: 6 * 3600 },
              )
            : p.link,
      })),
  );
  return {
    statusCode: 200,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify({ evento, pitches }),
  };
}
