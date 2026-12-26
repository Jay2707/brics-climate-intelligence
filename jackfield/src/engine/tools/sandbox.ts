import { getQuickJS } from "quickjs-emscripten";

const LIMIT_MS = 1000;
const LIMIT_BYTES = 32 * 1024 * 1024;

/** Runs untrusted JavaScript in QuickJS compiled to WebAssembly: no filesystem, no network, no
 *  process, capped memory and time. node:vm would share this process with the code. */
export async function runJavaScript(code: string): Promise<string> {
  const runtime = (await getQuickJS()).newRuntime();
  runtime.setMemoryLimit(LIMIT_BYTES);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + LIMIT_MS;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const vm = runtime.newContext();
  const log: string[] = [];
  const show = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value) ?? String(value));
  try {
    const print = vm.newFunction("log", (...args) => { if (log.length < 200) log.push(args.map((a) => show(vm.dump(a))).join(" ")); });
    const console = vm.newObject();
    vm.setProp(console, "log", print);
    vm.setProp(vm.global, "console", console);
    print.dispose();
    console.dispose();
    const result = vm.evalCode(code);
    if (result.error) {
      const e = vm.dump(result.error) as { name?: string; message?: string };
      result.error.dispose();
      throw new Error(e?.message === "interrupted" ? `Stopped after ${LIMIT_MS} ms` : `${e?.name ?? "Error"}: ${e?.message ?? "unknown"}`);
    }
    const value = vm.dump(result.value);
    result.value.dispose();
    return [...log, ...(value === undefined ? [] : [show(value)])].join("\n") || "(no output)";
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}
