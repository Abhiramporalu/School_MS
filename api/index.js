import { app } from "../backend/src/app.js";

export default function handler(req, res) {
  const requestUrl = new URL(req.url ?? "/", "http://localhost");
  const route = requestUrl.searchParams.get("__route");
  if (!route) {
    res.statusCode = 400;
    res.end("Missing API route");
    return;
  }

  requestUrl.searchParams.delete("__route");
  req.url = `/api/${route}${requestUrl.search}`;
  return app(req, res);
}
