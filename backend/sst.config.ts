/// <reference path="./.sst/platform/config.d.ts" />

// Backend de hackersfounders.mx/pitch (flagship stack: S3 + API Gateway + Lambda + DynamoDB).
// Sin Cognito: es un formulario público. El frontend vive en Hostinger (el sitio Astro de este repo).
const STAGES = ["dev", "production"];

export default $config({
  app(input) {
    if (!STAGES.includes(input?.stage ?? "")) {
      throw new Error(`Stage "${input?.stage}" no permitido. Usa: ${STAGES.join(", ")}`);
    }
    return {
      name: "hf-sonora-pitch",
      removal: input?.stage === "production" ? "retain" : "remove",
      protect: input?.stage === "production",
      home: "aws",
      providers: {
        aws: {
          region: "us-east-1",
          // Cuenta miembro propia de hf-sonora. Nunca otra cuenta.
          profile: "hf-sonora",
          defaultTags: { tags: { project: "hf-sonora", "managed-by": "sst" } },
        },
        random: "4.21.6",
      },
    };
  },
  async run() {
    $transform(sst.aws.Function, (args) => {
      args.runtime ??= "nodejs22.x";
    });
    const admin = await import("./infra/admin");
    const storage = await import("./infra/storage");
    const database = await import("./infra/database");
    const api = await import("./infra/api");
    return {
      api: api.api.url,
      bucket: storage.bucket.name,
      table: database.table.name,
      // Liga privada a la lista de pitches (la llave va en el #, nunca llega a los logs de Hostinger).
      adminUrl: $interpolate`https://hackersfounders.mx/pitch/lista#k=${admin.adminKey.result}`,
    };
  },
});
