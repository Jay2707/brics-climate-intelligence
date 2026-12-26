import { z } from "zod";

const flag = z.enum(["true", "false"]).default("false").transform((v) => v === "true");
const optional = z.string().optional().transform((v) => v || undefined);

export const env = z.object({
  DATABASE_URL: z.string().default("postgres://jackfield:jackfield@localhost:5432/jackfield"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  STUDIO_PASSWORD: optional,
  /** Keeps the studio shut until a password is set. On in the Docker image, where the port may face a network. */
  REQUIRE_PASSWORD: flag,
  ANTHROPIC_API_KEY: optional,
  OPENAI_API_KEY: optional,
  GOOGLE_API_KEY: optional,
  LOCAL_LLM_URL: optional,
  LOCAL_LLM_MODEL: z.string().default("llama3.3"),
  /** Lets tools and MCP servers reach localhost and private ranges. Off, so an agent cannot be talked into probing your network. */
  ALLOW_PRIVATE_NETWORK: flag,
  MCP_CONFIG: z.string().default("mcp.json"),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).default(8),
  /** Milliseconds between words from the dry-run model. */
  SIM_DELAY: z.coerce.number().int().min(0).default(18),
}).parse(process.env);
