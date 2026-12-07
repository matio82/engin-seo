import type http from "node:http";
import { handleNodeHttpRequest } from "../dist/server.js";

export default async function handler(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  await handleNodeHttpRequest(req, res);
}
