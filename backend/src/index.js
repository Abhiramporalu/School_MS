// #note
import { app, pool, prisma } from "./app.js";
const port = Number(process.env.PORT ?? 4e3);
const server = app.listen(port, () => {
  console.log(`School Management API listening on http://localhost:${port}`);
});
async function shutdown() {
  server.close();
  await prisma.$disconnect();
  await pool.end();
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
