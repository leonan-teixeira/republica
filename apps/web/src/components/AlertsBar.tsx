import type { Alert } from "../lib/alerts";

export function AlertsBar({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) return null;
  return (
    <ul className="alerts" aria-label="Alertas">
      {alerts.slice(0, 5).map((a) => (
        <li key={a.key} className={`alert alert-${a.level}`} role={a.level === "critical" ? "alert" : "status"}>
          <span aria-hidden="true">{a.level === "critical" ? "⛔" : a.level === "warn" ? "⚠" : "ℹ"}</span> {a.text}
        </li>
      ))}
      {alerts.length > 5 && <li className="muted small">E mais {alerts.length - 5} alerta(s).</li>}
    </ul>
  );
}
