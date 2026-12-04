// Lista los pitches de un meetup con links de descarga (válidos 7 días) para armar "Pitch time".
//   npm run pitches                       -> el evento más reciente con envíos
//   npm run pitches -- 2027-01-28-por-confirmar
import { DynamoDBClient, ScanCommand } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { unmarshall } from "@aws-sdk/util-dynamodb";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Resource } from "sst";

const raw = new DynamoDBClient({});
const db = DynamoDBDocumentClient.from(raw);
const s3 = new S3Client({});

let evento = process.argv[2];
if (!evento) {
  const scan = await raw.send(
    new ScanCommand({ TableName: Resource.Pitches.name, ProjectionExpression: "evento" }),
  );
  const all = [
    ...new Set((scan.Items ?? []).map((i) => unmarshall(i).evento).filter(Boolean)),
  ].sort();
  evento = all.at(-1);
  if (all.length > 1) console.log(`Eventos con pitches: ${all.join(", ")}\n`);
}
if (!evento) {
  console.log("Todavía no hay pitches.");
  process.exit(0);
}

const res = await db.send(
  new QueryCommand({
    TableName: Resource.Pitches.name,
    IndexName: "GSI1",
    KeyConditionExpression: "GSI1PK = :e",
    ExpressionAttributeValues: { ":e": `EVENTO#${evento}` },
  }),
);
const items = (res.Items ?? []).filter((i) => i.status === "received");
console.log(`# Pitches para ${evento}: ${items.length}\n`);
let n = 0;
for (const p of items) {
  const url =
    p.tipo === "pdf"
      ? await getSignedUrl(
          s3,
          new GetObjectCommand({ Bucket: Resource.PitchFiles.name, Key: p.fileKey }),
          {
            expiresIn: 7 * 24 * 3600,
          },
        )
      : p.link;
  console.log(`${++n}. ${p.startup} · ${p.nombre} (${p.contacto})`);
  if (p.descripcion) console.log(`   ${p.descripcion}`);
  console.log(`   ${p.tipo.toUpperCase()}: ${url}`);
  console.log(`   ${p.createdAt}\n`);
}
