import { useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, ReferenceLine,
} from 'recharts';
import { MODULES } from '../lib/modules';
import Gauge from '../components/Gauge';

const TYPE_COLORS = {
  'Brake Binding': '#B91C1C',
  'Severe Binding': '#7F1D1D',
  'CR Overcharge': '#D97706',
  'DV BC Defect': '#7C3AED',
  'Emergency Brake': '#0E7490',
  'Bad Odour Critical': '#B91C1C',
  'ACP Chain Pull': '#1E3A8A',
  'Temperature Increasing (Warning)': '#D97706',
};
const colorFor = (type) => TYPE_COLORS[type] || '#B91C1C';
const SENSOR_COLORS = ['#1E3A8A', '#B91C1C', '#0E7490', '#D97706', '#7C3AED', '#15803D'];
const PAGE_SIZE = 100;
const CSV_CAP = 400000;

function istToday() {
  return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}
function shiftDate(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400e3).toISOString().slice(0, 10);
}
function fmtDuration(s) {
  if (s == null) return '';
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Alert column for the raw readings: raised once, cleared once, blank in between.
function buildAlertMap(incidents) {
  const map = new Map();
  const put = (id, text) => map.set(id, map.has(id) ? `${map.get(id)} | ${text}` : text);
  for (const x of incidents || []) {
    const name = x.type.toUpperCase();
    if (x.startId === x.endId) put(x.startId, x.seq ? `${name} - ALERT (#${x.seq} for coach ${x.coach})` : `${name} - ALERT`);
    else {
      put(x.startId, `${name} - ALERT RAISED`);
      put(x.endId, `${name} - CLEARED (${fmtDuration(x.duration_s)})`);
    }
  }
  return map;
}

export default function Dashboard() {
  const [moduleKey, setModuleKey] = useState('brakeBinding');
  const mod = MODULES[moduleKey];
  const [device, setDevice] = useState(mod.devices[0].id);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  const [page, setPage] = useState(0);
  const [readings, setReadings] = useState(null);
  const [readingsTotal, setReadingsTotal] = useState(0);
  const [readingsLoading, setReadingsLoading] = useState(false);
  const [csvProgress, setCsvProgress] = useState(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const mk = p.get('module');
    const dv = p.get('device');
    const f = p.get('from');
    const t = p.get('to');
    const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    if (MODULES[mk] && MODULES[mk].devices.some((d) => d.id === dv) && isDay(f) && isDay(t)) {
      setModuleKey(mk);
      setDevice(dv);
      setFrom(f);
      setTo(t);
      fetchReport(mk, dv, f, t);
      return;
    }
    const today = istToday();
    setTo(today);
    setFrom(shiftDate(today, -89));
  }, []);

  function changeModule(key) {
    setModuleKey(key);
    setDevice(MODULES[key].devices[0].id);
    setReport(null);
    setReadings(null);
    setError('');
  }

  function quickRange(days) {
    const today = istToday();
    const newFrom = shiftDate(today, -(days - 1));
    setTo(today);
    setFrom(newFrom);
    fetchReport(moduleKey, device, newFrom, today);
  }

  const query = report ? `module=${report.module}&device=${encodeURIComponent(report.device)}&from=${report.from}&to=${report.to}` : '';

  async function fetchReport(mk, dv, f, t) {
    setLoading(true);
    setError('');
    setReport(null);
    setReadings(null);
    setReadingsTotal(0);
    try {
      const qs = `module=${mk}&device=${encodeURIComponent(dv)}&from=${f}&to=${t}`;
      const res = await fetch(`/api/report?${qs}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Request failed');
      setReport(json);
      setPage(0);
      window.history.replaceState(null, '', `?${qs}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  function loadReport() {
    fetchReport(moduleKey, device, from, to);
  }

  useEffect(() => {
    if (!report || !report.readings) return;
    let cancelled = false;
    setReadingsLoading(true);
    fetch(`/api/readings?${query}&page=${page}&pageSize=${PAGE_SIZE}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => {
        if (cancelled) return;
        if (!ok) throw new Error(j.error || 'Failed to load readings');
        setReadings(j);
        if (j.total != null) setReadingsTotal(j.total);
        else if (page === 0) setReadingsTotal((report.readings || 0) + (report.sensorOffExcluded || 0));
      })
      .catch((e) => !cancelled && setError(e.message))
      .finally(() => !cancelled && setReadingsLoading(false));
    return () => { cancelled = true; };
  }, [report, page, query]);

  const alertMap = useMemo(() => buildAlertMap(report && report.incidents), [report]);

  const typesInReport = useMemo(() => [...new Set(Object.values(report?.dailyCounts || {}).flatMap((o) => Object.keys(o)))], [report]);

  const dailyAlerts = useMemo(() => {
    if (!report) return [];
    const days = [];
    for (let d = report.from; d <= report.to; d = shiftDate(d, 1)) days.push({ day: d });
    const byDay = new Map(days.map((x) => [x.day, x]));
    for (const [d, types] of Object.entries(report.dailyCounts || {})) {
      const row = byDay.get(d);
      if (row) Object.assign(row, types);
    }
    return days;
  }, [report]);

  async function downloadCsv() {
    const total = readingsTotal;
    if (total > CSV_CAP) {
      setError(`This range has ${total.toLocaleString('en-IN')} readings. Please choose a shorter range (up to ${CSV_CAP.toLocaleString('en-IN')} readings) to download.`);
      return;
    }
    const size = 1000;
    const pages = Math.ceil(total / size);
    const results = new Array(pages);
    let done = 0;
    let next = 0;
    setCsvProgress(0);
    try {
      await Promise.all(Array.from({ length: Math.min(4, pages) }, async () => {
        while (next < pages) {
          const p = next++;
          const r = await fetch(`/api/readings?${query}&page=${p}&pageSize=${size}`);
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || 'Download failed');
          results[p] = j;
          done++;
          setCsvProgress(Math.round((done / pages) * 100));
        }
      }));
      const columns = results[0].columns;
      const dev = mod.devices.find((d) => d.id === report.device);
      const lines = [[...columns, 'Alert'].map(csvCell).join(',')];
      for (const res of results) for (const row of res.rows) lines.push([...row.cells, alertMap.get(row.id) || ''].map(csvCell).join(','));
      const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${mod.label.split(' ')[0]}_${(dev?.id || report.device).replace(/[^A-Za-z0-9_-]+/g, '_')}_${report.from}_to_${report.to}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setError(e.message);
    } finally {
      setCsvProgress(null);
    }
  }

  const dev = report ? mod.devices.find((d) => d.id === report.device) : null;
  const totalPages = Math.max(1, Math.ceil(readingsTotal / PAGE_SIZE));

  return (
    <>
      <Head><title>Smart Coach - Monitoring Reports</title></Head>
      <div className="header">
        <h1>Smart Coach - Monitoring Reports</h1>
        <p>Brake Binding, Bad Odour, ACP and Hot Axle - real sensor data with the corrected alert logic. All times in IST.</p>
      </div>

      <div className="container">
        <div className="controls">
          <div className="field">
            <label htmlFor="module">Report</label>
            <select id="module" value={moduleKey} onChange={(e) => changeModule(e.target.value)}>
              {Object.entries(MODULES).map(([key, m]) => <option key={key} value={key}>{m.label}</option>)}
            </select>
          </div>
          <div className="field wide">
            <label htmlFor="device">Device / Coach</label>
            <select id="device" value={device} onChange={(e) => setDevice(e.target.value)}>
              {mod.devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="from">From</label>
            <input id="from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="to">To</label>
            <input id="to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="quick">
            <button type="button" className="chip" onClick={() => quickRange(7)}>7 days</button>
            <button type="button" className="chip" onClick={() => quickRange(30)}>30 days</button>
            <button type="button" className="chip" onClick={() => quickRange(90)}>3 months</button>
          </div>
          <button type="button" className="btn" onClick={loadReport} disabled={loading || !from || !to}>
            {loading ? 'Analysing...' : 'Show Report'}
          </button>
        </div>

        {error && <div className="note error">{error}</div>}
        {loading && <div className="loading">Fetching readings and applying the alert logic. Long ranges can take up to a minute.</div>}

        {report && (
          <>
            <section className="panel report-head">
              <h2>{mod.title}</h2>
              <div className="meta">
                <div><span>Location</span>{dev?.location || mod.location}</div>
                <div><span>Device</span>{dev?.label}</div>
                <div><span>Coach</span>{dev?.coach}</div>
                <div><span>Train</span>{dev?.train}</div>
                <div><span>Selected period</span>{report.from} to {report.to} ({report.days} days)</div>
                <div><span>Readings in period</span>{(report.readings || 0).toLocaleString('en-IN')}</div>
                <div><span>First reading</span>{report.firstReading || '-'}</div>
                <div><span>Last reading</span>{report.lastReading || '-'}</div>
              </div>
              {report.daysWithData && report.readings > 0 && (
                <div className="days-line">
                  <span>Days with live data in this period ({report.daysWithData.length})</span>
                  {report.daysWithData.length <= 31 ? report.daysWithData.join(', ') : `${report.daysWithData[0]} ... ${report.daysWithData[report.daysWithData.length - 1]}`}
                </div>
              )}
              {!report.readings && <div className="note">No readings in this period - the device was not reporting.</div>}
              {report.capped && <div className="note">This range has more readings than one report can analyse; narrow the range for exact counts.</div>}
              {report.readings > 0 && report.conflictingReadings / report.readings > 0.05 && (
                <div className="note error">
                  Data quality warning: {(100 * report.conflictingReadings / report.readings).toFixed(1)}% of this device&apos;s readings
                  ({report.conflictingReadings.toLocaleString('en-IN')}) arrive at the same second as another reading with a BP more than 1 bar different.
                  The device is sending two conflicting data streams, so its alert counts are not reliable and should not be used until the device is checked.
                </div>
              )}
            </section>

            <section className="panel">
              <h3>Alert Logic</h3>
              <ul className="logic">{mod.logic.map((l) => <li key={l}>{l}</li>)}</ul>
            </section>

            {report.readings > 0 && (
              <>
                <h3 className="section-title">Alerts in Selected Period</h3>
                <div className="cards">
                  {mod.cards.map((c) => {
                    const v = report.counts[c.key];
                    const isAlert = c.key !== 'normalReadings' && c.key !== 'maxTemp' && c.key !== 'coachesMonitored' && v > 0;
                    return (
                      <div key={c.key} className={`card${isAlert ? ' alert' : ''}`}>
                        <div className="value">{v == null ? '-' : Number(v).toLocaleString('en-IN')}</div>
                        <div className="label">{c.label}</div>
                      </div>
                    );
                  })}
                </div>

                {moduleKey === 'brakeBinding' && (
                  <>
                    <h3 className="section-title">Pneumatic Gauges (0 - 6 bar)</h3>
                    <div className="cards gauges">
                      <Gauge label="BP" {...report.stats.bp} />
                      <Gauge label="BC" {...report.stats.bc} />
                      <Gauge label="FP" {...report.stats.fp} />
                      <Gauge label="CR" {...report.stats.cr} />
                      <div className="card info"><div className="value">{report.readings.toLocaleString('en-IN')}</div><div className="label">Readings analysed</div></div>
                      <div className="card info"><div className="value">{report.sensorOffExcluded.toLocaleString('en-IN')}</div><div className="label">Sensor-off readings excluded</div><div className="sub">{(report.conflictingReadings || 0).toLocaleString('en-IN')} conflicting same-second readings</div></div>
                    </div>
                  </>
                )}

                <h3 className="section-title">Alerts by Day</h3>
                <div className="panel chart">
                  {!report.incidentsTotal ? (
                    <div className="empty">No alerts in this period.</div>
                  ) : (
                    <ResponsiveContainer width="100%" height={280}>
                      <BarChart data={dailyAlerts}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="day" tick={{ fontSize: 11 }} minTickGap={24} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        {typesInReport.map((t) => <Bar key={t} dataKey={t} stackId="a" fill={colorFor(t)} isAnimationActive={false} />)}
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {report.timeseries && report.timeseries.length > 0 && (
                  <>
                    <h3 className="section-title">Readings Over Time</h3>
                    <div className="panel chart">
                      <ResponsiveContainer width="100%" height={320}>
                        <LineChart data={report.timeseries}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={48} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend />
                          {moduleKey === 'brakeBinding' && [
                            <Line key="bp" type="monotone" dataKey="bp" stroke="#1E3A8A" dot={false} name="BP (bar, lowest)" isAnimationActive={false} />,
                            <Line key="bc" type="monotone" dataKey="bc" stroke="#B91C1C" dot={false} name="BC (bar, highest)" isAnimationActive={false} />,
                            <Line key="fp" type="monotone" dataKey="fp" stroke="#0E7490" dot={false} name="FP (bar, lowest)" isAnimationActive={false} />,
                            <Line key="cr" type="monotone" dataKey="cr" stroke="#D97706" dot={false} name="CR (bar, highest)" isAnimationActive={false} />,
                          ]}
                          {moduleKey === 'badOdour' && [
                            <Line key="voc" type="monotone" dataKey="voc" stroke="#B91C1C" dot={false} name="Highest VOC index" connectNulls={false} isAnimationActive={false} />,
                            <ReferenceLine key="ref" y={250} stroke="#7F1D1D" strokeDasharray="4 4" label={{ value: 'Critical 250', fontSize: 10, fill: '#7F1D1D' }} />,
                          ]}
                          {moduleKey === 'hotAxle' && (report.sensorKeys || []).map((s, i) => (
                            <Line key={s} type="monotone" dataKey={s} stroke={SENSOR_COLORS[i % SENSOR_COLORS.length]} dot={false} connectNulls name={`${s} (C)`} isAnimationActive={false} />
                          ))}
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </>
                )}

                {moduleKey === 'acp' && report.coaches && (
                  <>
                    <h3 className="section-title">Coach-wise Alerts</h3>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Coach</th><th>Technical ID</th><th>Device</th><th>Readings</th><th>Alerts</th></tr></thead>
                        <tbody>
                          {report.coaches.map((c) => (
                            <tr key={`${c.deviceId}-${c.techId}`}><td>{c.coach}</td><td>{c.techId}</td><td>{c.deviceId}</td><td>{c.readings.toLocaleString('en-IN')}</td><td>{c.blocked ? 'excluded' : c.alerts}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {moduleKey === 'hotAxle' && report.sensors && (
                  <>
                    <h3 className="section-title">Sensor-wise Summary</h3>
                    <div className="table-wrap">
                      <table>
                        <thead><tr><th>Axle Sensor</th><th>Readings</th><th>Min Temp (C)</th><th>Max Temp (C)</th><th>Warnings</th><th>Critical</th><th>First Reading</th><th>Last Reading</th></tr></thead>
                        <tbody>
                          {report.sensors.map((s) => (
                            <tr key={s.sensor}><td>{s.sensor}</td><td>{s.readings.toLocaleString('en-IN')}</td><td>{s.minTemp}</td><td>{s.maxTemp}</td><td>{s.warnings}</td><td>{s.critical}</td><td>{s.firstReading}</td><td>{s.lastReading}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                <h3 className="section-title">Alert Details ({(report.incidentsTotal || 0).toLocaleString('en-IN')})</h3>
                {report.incidentsTotal > report.incidents.length && (
                  <div className="note">Showing the first {report.incidents.length.toLocaleString('en-IN')} of {report.incidentsTotal.toLocaleString('en-IN')} alerts. The counts and the chart above include all of them. Choose a shorter date range to list every alert and to mark all of them in the readings table and CSV.</div>
                )}
                {report.incidents.length === 0 ? (
                  <div className="panel empty">No alerts in this period.</div>
                ) : (
                  <div className="table-wrap scroll">
                    <table>
                      <thead><tr><th>#</th><th>Raised (IST)</th><th>Cleared (IST)</th><th>Alert</th><th>Duration</th><th>Detail</th></tr></thead>
                      <tbody>
                        {report.incidents.map((x, i) => (
                          <tr key={`${x.type}-${x.startId}-${i}`}>
                            <td>{i + 1}</td>
                            <td>{x.time}</td>
                            <td>{x.startId === x.endId ? '-' : x.endTime}</td>
                            <td><span className="tag" style={{ background: colorFor(x.type) }}>{x.type}</span></td>
                            <td>{fmtDuration(x.duration_s) || '-'}</td>
                            <td>{x.detail || (x.bc_max != null ? `BC max ${x.bc_max} bar` : '')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="data-head">
                  <h3 className="section-title">All Readings in Selected Period</h3>
                  <button type="button" className="btn secondary" onClick={downloadCsv} disabled={csvProgress !== null || !readingsTotal}>
                    {csvProgress !== null ? `Preparing CSV... ${csvProgress}%` : 'Download CSV'}
                  </button>
                </div>
                <div className="table-wrap">
                  {readings ? (
                    <table>
                      <thead><tr>{readings.columns.map((c) => <th key={c}>{c}</th>)}<th>Alert</th></tr></thead>
                      <tbody>
                        {readings.rows.map((r) => {
                          const alert = alertMap.get(r.id);
                          return (
                            <tr key={r.id} className={alert ? 'alert-row' : ''}>
                              {r.cells.map((c, i) => <td key={i}>{c == null ? '' : String(c)}</td>)}
                              <td className="alert-cell">{alert || ''}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  ) : <div className="empty">Loading readings...</div>}
                </div>
                <div className="pager">
                  <button type="button" className="chip" onClick={() => setPage(0)} disabled={page === 0 || readingsLoading}>First</button>
                  <button type="button" className="chip" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0 || readingsLoading}>Previous</button>
                  <span>Page {page + 1} of {totalPages.toLocaleString('en-IN')} ({readingsTotal.toLocaleString('en-IN')} readings)</span>
                  <button type="button" className="chip" onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1 || readingsLoading}>Next</button>
                  <button type="button" className="chip" onClick={() => setPage(totalPages - 1)} disabled={page >= totalPages - 1 || readingsLoading}>Last</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}
