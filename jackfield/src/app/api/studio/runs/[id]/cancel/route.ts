import { cancel } from "@/engine/run";
import { studio, uuid } from "@/server/http";

export const POST = studio(async (_, p) => cancel(uuid(p.id)));
