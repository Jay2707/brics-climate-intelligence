import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

/* A small example MCP server for the Support desk template: three tools over made-up data.
   Copy this file to start your own, then list it in mcp.json. */

const orders = [
  { order_id: "A-1042", customer: "Mira Sen", item: "Pour-over kettle, 1 L", amount: 89.5, status: "delivered", delivered_on: "2026-12-19" },
  { order_id: "A-1043", customer: "Tomás Ruiz", item: "Hand grinder", amount: 129, status: "in transit", eta: "2026-12-30" },
  { order_id: "A-1057", customer: "Aiko Mori", item: "Filter papers, 200", amount: 14, status: "processing" },
];
const policies = [
  { title: "Refunds", text: "Damaged or faulty items can be refunded in full within 30 days of delivery. No return needed under $100." },
  { title: "Shipping", text: "Standard shipping takes 3 to 6 working days. Late orders are refunded the shipping fee." },
  { title: "Exchanges", text: "Unused items can be exchanged within 60 days. The customer pays return shipping." },
];
const refunds = new Map<string, number>();
const orderId = z.string().regex(/^A-\d{4}$/).describe("Order number, like A-1042");
const reply = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data) }] });

const server = new McpServer({ name: "helpdesk", version: "1.0.0" });

server.registerTool("lookup_order", {
  description: "Look up an order by its number: item, amount, delivery status.",
  inputSchema: { order_id: orderId },
  annotations: { readOnlyHint: true },
}, async ({ order_id }) => {
  const order = orders.find((o) => o.order_id === order_id.toUpperCase());
  return order ? reply({ ...order, refunded: refunds.get(order.order_id) ?? 0 }) : { ...reply({ error: `No order ${order_id}` }), isError: true };
});

server.registerTool("search_policies", {
  description: "Search store policies on refunds, damaged items, shipping, late orders and exchanges.",
  inputSchema: { query: z.string() },
  annotations: { readOnlyHint: true },
}, async ({ query }) => {
  const terms = query.toLowerCase().match(/[a-z]{4,}/g) ?? [];
  const score = (p: (typeof policies)[number]) => terms.filter((t) => `${p.title} ${p.text}`.toLowerCase().includes(t.slice(0, 5))).length;
  return reply(policies.filter((p) => score(p) > 0).sort((a, b) => score(b) - score(a)).slice(0, 2));
});

server.registerTool("issue_refund", {
  description: "Refund an order to the original payment card. Moves real money.",
  inputSchema: { order_id: orderId, amount: z.number().positive(), reason: z.string() },
  annotations: { readOnlyHint: false, destructiveHint: true },
}, async ({ order_id, amount }) => {
  const order = orders.find((o) => o.order_id === order_id.toUpperCase());
  if (!order) return { ...reply({ error: `No order ${order_id}` }), isError: true };
  const already = refunds.get(order_id) ?? 0;
  if (already + amount > order.amount) return { ...reply({ error: `Refund would exceed the order total of $${order.amount}` }), isError: true };
  refunds.set(order_id, already + amount);
  return reply({ refunded: amount, order_id });
});

await server.connect(new StdioServerTransport());
