import { initFaro } from "@cdd-team/faro";

const { reportError, log, trackEvent } = initFaro({
	endpoint: "/telemetry",
	app: { name: "cellestial", environment: "production", release: "abc123" },
});
reportError(new Error("Export failed"));
log.info("Export started", { component: "export" });
trackEvent("notebook_export_started", { format: "pdf" });
