type Context = Record<string, string>;
type Level = "info" | "warn" | "error";
type ReportLog = (message: string, context?: Context) => void;

interface FaroOptions {
	endpoint: string;
	app: { name: string; environment: string; release: string };
}

interface Faro {
	reportError: (error: unknown) => void;
	log: Record<Level, ReportLog>;
	trackEvent: (name: string, context?: Context) => void;
}

interface Frame {
	filename: string;
	function?: string;
	lineno: number;
	colno?: number;
}

const errorTypes = new Set([
	"Error",
	"TypeError",
	"ReferenceError",
	"RangeError",
	"SyntaxError",
	"URIError",
	"EvalError",
	"AggregateError",
	"DOMException",
]);
const privateField =
	/cookie|authorization|password|token|secret|session|user.?id|notebook.?id|content|payload|request|body|email/i;
const privateValue =
	/bearer\s+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b[\w-]{24,}\b/i;

function diagnosticText(text: string): string {
	if (privateField.test(text) || privateValue.test(text) || /[=/?#<>{}\r\n]/.test(text)) {
		return "[redacted]";
	}
	return text.slice(0, 256);
}

function cleanContext(context?: Context): Context | undefined {
	if (!context) return undefined;
	return Object.fromEntries(
		Object.entries(context)
			.filter(([key]) => /^[a-z][\w.-]{0,40}$/i.test(key) && diagnosticText(key) === key)
			.slice(0, 16)
			.map(([key, value]) => [key, diagnosticText(value)]),
	);
}

function frame(filename: string, lineno: number, colno?: number, name?: string): Frame | undefined {
	const url = URL.parse(filename);
	if (!url) return undefined;
	if (!["https:", "http:"].includes(url.protocol)) return undefined;
	// Only script paths are sent. Page URLs and extension frames may identify a user.
	if (!/\.(?:[cm]?js|tsx?)$/.test(url.pathname)) return undefined;
	return {
		filename: url.origin + url.pathname,
		function:
			name && /^[\w.$<> ]{1,80}$/.test(name) && diagnosticText(name) === name ? name : undefined,
		lineno,
		colno,
	};
}

function stackFrames(stack: string | undefined): Frame[] {
	const frames: Frame[] = [];
	for (const line of (stack ?? "").split("\n").slice(0, 40)) {
		const match = /^(.*?)((?:https?):\/\/\S+?):(\d+)(?::(\d+))?\)?$/.exec(line.trim());
		const filename = match?.[2];
		if (!filename || !match?.[3]) continue;
		const name = match[1]
			?.replace(/^at\s+/, "")
			.replace(/[@(]$/, "")
			.trim();
		const item = frame(filename, Number(match[3]), match[4] ? Number(match[4]) : undefined, name);
		if (item) frames.push(item);
	}
	return frames;
}

/**
 * Подключает браузерную телеметрию. В логах и атрибутах используйте технические константы.
 * @param options Адрес приёмника и технические метаданные сборки.
 * @returns Методы отправки исключений, логов и событий.
 */
export function initFaro({ endpoint, app }: FaroOptions): Faro {
	const meta = { app: { name: app.name, environment: app.environment, release: app.release } };
	const reported = new WeakSet<object>();

	async function send(payload: object): Promise<void> {
		try {
			await fetch(endpoint, {
				method: "POST",
				credentials: "omit",
				referrerPolicy: "no-referrer",
				redirect: "error",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ meta, ...payload }),
			});
		} catch {
			// Ошибки доставки не должны порождать новые события.
		}
	}

	function report(error: unknown, fallback?: ErrorEvent): void {
		try {
			if (error && typeof error === "object") {
				if (reported.has(error)) return;
				reported.add(error);
			}
			const type = error instanceof Error && errorTypes.has(error.name) ? error.name : "Error";
			const frames = stackFrames(error instanceof Error ? error.stack : undefined);
			if (!frames.length && fallback?.filename && fallback.lineno) {
				const item = frame(fallback.filename, fallback.lineno, fallback.colno || undefined);
				if (item) frames.push(item);
			}
			// Текст исключения может содержать произвольные пользовательские данные.
			const timestamp = new Date().toISOString();
			const value = type !== "Error" ? type : fallback ? "Browser error" : "Application error";
			void send({ exceptions: [{ type, value, timestamp, stacktrace: { frames } }] });
		} catch {
			// Пользовательские объекты ошибок могут выбрасывать исключения при чтении свойств.
		}
	}

	function logMessage(level: Level, message: string, context?: Context): void {
		void send({
			logs: [
				{
					message: diagnosticText(message),
					level,
					timestamp: new Date().toISOString(),
					context: cleanContext(context),
				},
			],
		});
	}

	window.addEventListener("error", (event) => {
		if (event instanceof ErrorEvent) report(event.error, event);
	});
	window.addEventListener("unhandledrejection", (event) => report(event.reason));

	return {
		reportError: (error) => report(error),
		log: {
			info: (message, context) => logMessage("info", message, context),
			warn: (message, context) => logMessage("warn", message, context),
			error: (message, context) => logMessage("error", message, context),
		},
		trackEvent(name, context) {
			if (!/^[a-z][\w.-]{0,80}$/i.test(name) || diagnosticText(name) !== name) return;
			void send({
				events: [{ name, timestamp: new Date().toISOString(), attributes: cleanContext(context) }],
			});
		},
	};
}
