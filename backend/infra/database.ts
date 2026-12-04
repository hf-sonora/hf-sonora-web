// Tabla única. PK/SK por navegador (para el límite de 3) y GSI1 por evento (para la lista de pitches).
export const table = new sst.aws.Dynamo("Pitches", {
  fields: {
    PK: "string",
    SK: "string",
    GSI1PK: "string",
    GSI1SK: "string",
  },
  primaryIndex: { hashKey: "PK", rangeKey: "SK" },
  globalIndexes: {
    GSI1: { hashKey: "GSI1PK", rangeKey: "GSI1SK" },
  },
  ttl: "expiresAt",
});
