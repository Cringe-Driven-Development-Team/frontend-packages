import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { initFaro } from "../src/index.ts";

const app = { name: "cellestial", environment: "production", release: "abc123" };
const originalFetch = globalThis.fetch;
const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
let browser: EventTarget;
const requests: Array<{ url: unknown; options: RequestInit; payload: Record<string, unknown> }> =
	[];

beforeEach(() => {
	browser = new EventTarget();
	Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
	requests.length = 0;
	globalThis.fetch = Object.assign(
		mock(async (url: unknown, options: RequestInit) => {
			requests.push({ url, options, payload: JSON.parse(String(options.body)) });
			return new Response(null, { status: 204 });
		}),
		{ preconnect: originalFetch.preconnect },
	) as typeof fetch;
});

afterEach(() => {
	globalThis.fetch = originalFetch;
	if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
	else Reflect.deleteProperty(globalThis, "window");
});

test("события браузера и явный вызов отправляют исключения с кадрами и без дубля", () => {
	const faro = initFaro({ endpoint: "/telemetry", app });
	const thrown = new TypeError("token=private");
	thrown.stack =
		"TypeError: token=private\n    at render (https://cdn.cellestial.ru/releases/abc/main.js?token=private#hash:4:12)";
	browser.dispatchEvent(new ErrorEvent("error", { error: thrown }));
	faro.reportError(thrown);
	const rejection = new Event("unhandledrejection");
	Object.defineProperty(rejection, "reason", {
		value: new Error("Содержимое блокнота"),
	});
	browser.dispatchEvent(rejection);
	faro.reportError("Чувствительный текст");
	expect(requests).toHaveLength(3);
	expect(requests[0]?.payload).toMatchObject({
		meta: { app },
		exceptions: [
			{
				type: "TypeError",
				stacktrace: {
					frames: [
						{
							filename: "https://cdn.cellestial.ru/releases/abc/main.js",
							function: "render",
							lineno: 4,
							colno: 12,
						},
					],
				},
			},
		],
	});
	expect(requests[0]?.options).toMatchObject({
		method: "POST",
		credentials: "omit",
		referrerPolicy: "no-referrer",
	});
	expect(JSON.stringify(requests)).not.toContain("private");
	expect(JSON.stringify(requests)).not.toContain("Содержимое блокнота");
	expect(JSON.stringify(requests)).not.toContain("Чувствительный текст");
});

test("для ошибки без стека используются координаты ErrorEvent", () => {
	initFaro({ endpoint: "/telemetry", app });
	browser.dispatchEvent(
		new ErrorEvent("error", {
			filename: "https://cdn.cellestial.ru/releases/abc/main.js?secret=private",
			lineno: 5,
			colno: 9,
		}),
	);
	expect(requests[0]?.payload).toMatchObject({
		exceptions: [
			{
				stacktrace: {
					frames: [
						{ filename: "https://cdn.cellestial.ru/releases/abc/main.js", lineno: 5, colno: 9 },
					],
				},
			},
		],
	});
});

test("логи и именованное событие отправляются отдельно с метаданными релиза", () => {
	const { log, trackEvent } = initFaro({ endpoint: "/telemetry", app });
	log.info("Export started", { component: "export" });
	log.warn("Retry");
	log.error("Authorization: Bearer private", { userId: "private", details: "name@example.com" });
	trackEvent("notebook_export_started", { format: "pdf" });
	trackEvent("token=private");
	expect(requests).toHaveLength(4);
	expect(requests.every(({ payload }) => !("exceptions" in payload))).toBe(true);
	expect(requests[0]?.payload).toMatchObject({
		meta: { app },
		logs: [{ level: "info", message: "Export started", context: { component: "export" } }],
	});
	expect(requests[1]?.payload).toMatchObject({ logs: [{ level: "warn", message: "Retry" }] });
	expect(requests[2]?.payload).toMatchObject({
		logs: [{ level: "error", message: "[redacted]", context: { details: "[redacted]" } }],
	});
	expect(requests[3]?.payload).toMatchObject({
		meta: { app },
		events: [{ name: "notebook_export_started", attributes: { format: "pdf" } }],
	});
	expect(JSON.stringify(requests)).not.toContain("private");
	expect(JSON.stringify(requests)).not.toContain("name@example.com");
});

test("отклонённый fetch не создаёт повторную телеметрию", async () => {
	const fetch = mock(async () => {
		throw new Error("offline");
	});
	globalThis.fetch = Object.assign(fetch, { preconnect: originalFetch.preconnect });
	const { log, trackEvent, reportError } = initFaro({ endpoint: "/telemetry", app });
	expect(log.info("Export started")).toBeUndefined();
	expect(trackEvent("notebook_export_started")).toBeUndefined();
	expect(reportError(new Error("offline"))).toBeUndefined();
	await Bun.sleep(0);
	expect(fetch).toHaveBeenCalledTimes(3);
});
