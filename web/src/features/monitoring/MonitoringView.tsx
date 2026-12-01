import React, { useEffect, useState } from 'react';
import { Activity, AlertTriangle, Cpu, Database, RefreshCw, Server } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest } from '../../services/api';

export function MonitoringView() {
  const [data, setData] = useState<any>(null);
  const [gateway, setGateway] = useState<any>(null);
  const [loadError, setLoadError] = useState('');

  async function refresh() {
    try {
      const [m, g] = await Promise.all([
        apiRequest('/api/v1/admin/monitoring'),
        apiRequest('/api/gateway/status'),
      ]);
      setData(m);
      setGateway(g);
      setLoadError('');
    } catch (e) {
      setLoadError((e as Error).message || 'Unable to reach FRENZO telemetry.');
    }
  }

  useEffect(() => {
    void refresh();
    const t = setInterval(() => {
      if (document.visibilityState !== 'hidden') void refresh();
    }, 4000);
    const onVis = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  if (!data) {
    if (loadError) {
      return (
        <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 10 }}>
          <strong style={{ color: 'var(--fz-warning)' }}>Telemetry Unavailable</strong>
          <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>{loadError}</p>
          <LiquidGlassButton size="sm" variant="glass" style={{ width: 'fit-content' }} onClick={() => void refresh()}>
            <RefreshCw size={14} /> Retry
          </LiquidGlassButton>
        </LiquidGlassCard>
      );
    }
    return <LiquidGlassCard className="fz-card-pad">Loading live 3-server telemetry...</LiquidGlassCard>;
  }

  const alerts: string[] = [];
  for (const s of data.servers || []) {
    if (!s.reachable) alerts.push(`Service ${s.serviceName} unreachable`);
    if (s.errorRatePercent > 5) alerts.push(`High error rate on ${s.serviceName}: ${s.errorRatePercent}%`);
    if (s.p95LatencyMs > 300) alerts.push(`Elevated p95 latency on ${s.serviceName}: ${s.p95LatencyMs}ms`);
  }

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>Enterprise 3-Server Telemetry</h1>
          <p style={{ margin: 0, color: 'var(--fz-text-muted)' }}>
            Live metrics across API Gateway, Application Server, Gaming Server, and Communication Server.
          </p>
        </div>
        <LiquidGlassButton size="sm" variant="glass" onClick={() => void refresh()}>
          <RefreshCw size={14} /> Refresh
        </LiquidGlassButton>
      </div>

      {alerts.length > 0 && (
        <LiquidGlassCard className="fz-card-pad" style={{ borderColor: 'var(--fz-warning)', color: 'var(--fz-warning)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
            <AlertTriangle size={18} /> Active Infrastructure Alerts
          </div>
          <ul style={{ margin: '6px 0 0' }}>{alerts.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </LiquidGlassCard>
      )}

      <div className="fz-grid-4">
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label"><Database size={13} /> Registered Users</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700 }}>{data.counts.registeredUsers}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label"><Activity size={13} /> Active Online Users</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-success)' }}>{data.counts.activeUsers}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label">Active Game Rooms</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-primary)' }}>{data.counts.activeRooms}</div>
        </LiquidGlassCard>
        <LiquidGlassCard className="fz-card-pad">
          <div className="fz-label">Active Game Sessions</div>
          <div className="fz-mono" style={{ fontSize: '1.8rem', fontWeight: 700, color: 'var(--fz-secondary)' }}>{data.counts.activeGames}</div>
        </LiquidGlassCard>
      </div>

      <div className="fz-grid-3">
        {(data.servers || []).map((srv: any) => (
          <LiquidGlassCard key={srv.serviceName} className="fz-card-pad" style={{ display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Server size={16} /> {srv.serviceName}
              </strong>
              <span className="fz-pill" style={{ color: srv.reachable ? 'var(--fz-success)' : 'var(--fz-danger)' }}>
                {srv.reachable ? 'HEALTHY' : 'DEGRADED'}
              </span>
            </div>
            <div className="fz-mono" style={{ fontSize: '0.84rem', display: 'grid', gap: 4 }}>
              <div>Port: :{srv.port} • Uptime: {srv.uptimeSec}s</div>
              <div>Requests: {srv.requestsTotal} • Errors: {srv.errorsTotal} ({srv.errorRatePercent}%)</div>
              <div>Active HTTP: {srv.activeHttpConnections} • WS: {srv.activeWsConnections}</div>
              <div>Latency Avg / p95: {srv.avgLatencyMs}ms / {srv.p95LatencyMs}ms</div>
              <div><Cpu size={12} /> RAM RSS: {srv.memoryRssMb} MB • Heap: {srv.memoryHeapUsedMb} MB</div>
            </div>
          </LiquidGlassCard>
        ))}
      </div>

      {gateway?.pools && (
        <LiquidGlassCard className="fz-card-pad">
          <h2 className="fz-display" style={{ marginTop: 0 }}>Load Balancer Least-Connections Pools</h2>
          <div className="fz-grid-3">
            {gateway.pools.map((p: any) => (
              <div key={p.name} style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-border)' }}>
                <strong>{p.name}</strong>
                {p.nodes.map((n: any) => (
                  <div key={n.url} className="fz-mono" style={{ fontSize: '0.8rem', marginTop: 6, color: 'var(--fz-text-muted)' }}>
                    {n.url} • {n.healthy ? 'UP' : 'DOWN'} • Conns: {n.activeConnections} • CB: {n.circuitBreaker.state}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </LiquidGlassCard>
      )}
    </div>
  );
}
