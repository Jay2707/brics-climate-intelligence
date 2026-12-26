import { follow } from "@/engine/bus";
import { sse, studio, uuid } from "@/server/http";

export const GET = studio(async (req, p) => {
  const id = uuid(p.id);
  const after = /^\d+-\d+$/.exec(req.headers.get("last-event-id") ?? "")?.[0] ?? "0";
  return sse(async function* (signal) {
    for await (const item of follow(id, after, signal)) yield item && { id: item.id, data: item.event };
  }, req);
});
