import { ORIGINS } from "./origins";

// PDFs privados. Se suben con un presigned POST (máx 10 MB, solo application/pdf).
export const bucket = new sst.aws.Bucket("PitchFiles", {
  cors: {
    allowOrigins: ORIGINS,
    allowMethods: ["POST"],
    allowHeaders: ["*"],
    maxAge: "1 day",
  },
});
