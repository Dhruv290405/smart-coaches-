// Semicircular pneumatic gauge, 0-6 bar, like the gauges in the Smart Coach app.
const MAX = 6;

function polar(cx, cy, r, value) {
  const angle = Math.PI * (1 - Math.min(MAX, Math.max(0, value)) / MAX);
  return [cx + r * Math.cos(angle), cy - r * Math.sin(angle)];
}

function arc(cx, cy, r, from, to) {
  const [x1, y1] = polar(cx, cy, r, from);
  const [x2, y2] = polar(cx, cy, r, to);
  return `M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}`;
}

export default function Gauge({ label, median, min, max }) {
  const cx = 90; const cy = 86; const r = 66;
  const v = Number.isFinite(median) ? Math.min(MAX, Math.max(0, median)) : 0;
  const [nx, ny] = polar(cx, cy, r - 12, v);
  const gradId = `gauge-grad-${label}`;
  return (
    <div className="card gauge-card">
      <svg viewBox="0 0 180 112" width="100%" role="img" aria-label={`${label} ${median ?? '-'} bar`}>
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#60A5FA" />
            <stop offset="100%" stopColor="#2563EB" />
          </linearGradient>
        </defs>
        <path d={arc(cx, cy, r, 0, MAX)} stroke="#E2E8F0" strokeWidth="14" fill="none" strokeLinecap="round" />
        {v > 0 && (
          <path d={arc(cx, cy, r, 0, v)} stroke={`url(#${gradId})`} strokeWidth="14" fill="none" strokeLinecap="round" />
        )}
        {Array.from({ length: MAX + 1 }, (_, i) => {
          const [tx1, ty1] = polar(cx, cy, r - 7, i);
          const [tx2, ty2] = polar(cx, cy, r - 2, i);
          const [lx, ly] = polar(cx, cy, r + 11, i);
          return (
            <g key={i}>
              <line x1={tx1} y1={ty1} x2={tx2} y2={ty2} stroke="#94A3B8" strokeWidth="1.5" strokeLinecap="round" />
              <text x={lx} y={ly + 3} fontSize="9" fontWeight="500" textAnchor="middle" fill="#64748B">{i}</text>
            </g>
          );
        })}
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#1E3A8A" strokeWidth="3" strokeLinecap="round" />
        <circle cx={cx} cy={cy} r="5.5" fill="#1E3A8A" />
        <circle cx={cx} cy={cy} r="2" fill="#FFFFFF" />
        <text x={cx} y={cy + 22} fontSize="15" fontWeight="700" textAnchor="middle" fill="#0F172A">{median ?? '-'} bar</text>
      </svg>
      <div className="label">{label} - median</div>
      <div className="sub">range {min ?? '-'} to {max ?? '-'} bar</div>
    </div>
  );
}
