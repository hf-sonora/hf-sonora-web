import { bucket } from "./storage";
import { table } from "./database";
import { ORIGINS } from "./origins";

export const api = new sst.aws.ApiGatewayV2("PitchApi", {
  cors: {
    allowOrigins: ORIGINS,
    allowMethods: ["POST"],
    allowHeaders: ["content-type"],
    maxAge: "1 day",
  },
  transform: {
    stage: {
      defaultRouteSettings: {
        throttlingBurstLimit: 20,
        throttlingRateLimit: 10,
      },
    },
  },
});

const handler = {
  link: [bucket, table],
  timeout: "10 seconds" as const,
  memory: "256 MB" as const,
};

api.route("POST /pitch", { handler: "src/pitch.create", ...handler });
api.route("POST /pitch/confirm", { handler: "src/pitch.confirm", ...handler });
