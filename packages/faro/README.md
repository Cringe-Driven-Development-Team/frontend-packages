# @cdd-team/faro

Клиент отправляет исключения, явные диагностические логи и именованные события в
`faro.receiver` Grafana Alloy. Вызовите `initFaro` один раз при запуске браузерного
приложения и храните возвращённые методы.

```ts
import { initFaro } from "@cdd-team/faro";

const { reportError, log, trackEvent } = initFaro({
	endpoint: "/telemetry",
	app: { name: "cellestial", environment: "production", release: buildSha },
});

log.info("Export started", { component: "export" });
trackEvent("notebook_export_started", { format: "pdf" });
```

Перехваченные исключения передавайте через `reportError(error)`. Глобальные
`error` и `unhandledrejection` собираются автоматически. В записи исключения
остаются тип, техническое сообщение и координаты кадров. Передавайте в логи,
имена событий и контекст только технические константы из кода приложения.
`log.error()` отправляет запись уровня `error` в логах.
