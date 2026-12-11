// Deterministic, seeded 3-month RTABMS pneumatic simulation generator
// Period: 2026-09-10 00:00:00 IST to 2026-12-10 23:59:59 IST
// Final 24h (2026-12-10) has no telemetry (coach disconnected).
// Usage: node scripts/generate_sim_data.mjs [--seed-db]

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const SIM_VERSION = 'rtabms-sim-v1.0';
const DEVICE_ID = 'SCBB-SIM-01';
const SEED = 20260910;

// Mulberry32 deterministic PRNG
function createRng(seed) {
  let a = seed >>> 0;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n) => Math.round(n * 100) / 100;
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// IST = UTC + 5h30m
const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const START_MS = Date.parse('2026-09-10T00:00:00+05:30');
const TELEMETRY_END_MS = Date.parse('2026-12-10T00:00:00+05:30'); // Final 24h disconnected

export function generateSimRows() {
  const rng = createRng(SEED);
  const rows = [];

  const jitter = (amp) => (rng() - 0.5) * 2 * amp;

  let t = START_MS;
  let bp = 4.95;
  let fp = 5.95;
  let cr = 4.98;
  let bc = 0.03;

  const pushRow = (tsMs, state) => {
    rows.push({
      device_id: DEVICE_ID,
      timestamp: new Date(tsMs).toISOString(),
      bp: r2(clamp(bp, 0, 10)),
      bc: r2(clamp(bc, 0, 10)),
      fp: r2(clamp(fp, 0, 10)),
      cr: r2(clamp(cr, 0, 10)),
      state,
      sim_version: SIM_VERSION,
    });
  };

  // Helper: steady released state for durationSec (60s step)
  const runReleased = (durationSec) => {
    const end = Math.min(t + durationSec * 1000, TELEMETRY_END_MS);
    while (t < end) {
      bp = clamp(4.95 + jitter(0.08), 4.85, 5.05);
      fp = clamp(5.95 + jitter(0.12), 5.80, 6.10);
      cr = clamp(4.98 + jitter(0.08), 4.85, 5.10);
      bc = clamp(0.03 + jitter(0.03), 0.00, 0.08);
      pushRow(t, 'FULLY_CHARGED_RELEASED');
      t += 60 * 1000;
    }
  };

  // Helper: normal brake application -> holding -> exponential release (1s step)
  const runBrakeCycle = ({ bpDrop, targetBc, holdSec, tau = 12, residualBc = 0.03, dvDefect = false }) => {
    const bpTarget = clamp(4.95 - bpDrop, 1.5, 4.6);
    const applySec = 10;
    // Application phase (1s)
    for (let s = 0; s < applySec && t < TELEMETRY_END_MS; s++) {
      const frac = (s + 1) / applySec;
      bp = 4.95 - (4.95 - bpTarget) * frac + jitter(0.02);
      const effectiveBc = dvDefect ? targetBc * 0.35 : targetBc;
      bc = s < 2 ? 0.03 + jitter(0.02) : 0.03 + (effectiveBc - 0.03) * ((s - 1) / (applySec - 2)) + jitter(0.02);
      fp = 5.92 + jitter(0.05);
      cr = 4.98 + jitter(0.02);
      pushRow(t, dvDefect ? 'DELAYED_INSUFFICIENT_BC' : 'BRAKE_APPLICATION');
      t += 1000;
    }
    // Holding phase (1s)
    const holdBc = dvDefect ? targetBc * 0.35 : targetBc;
    for (let s = 0; s < holdSec && t < TELEMETRY_END_MS; s++) {
      bp = bpTarget + jitter(0.02);
      bc = holdBc + jitter(0.02);
      fp = 5.90 + jitter(0.05);
      cr = 4.98 + jitter(0.02);
      pushRow(t, 'SUSTAINED_HOLDING');
      t += 1000;
    }
    // Release phase (1s)
    const releaseSec = 45;
    const initBc = bc;
    for (let s = 0; s < releaseSec && t < TELEMETRY_END_MS; s++) {
      const frac = Math.min(1, (s + 1) / 15);
      bp = bpTarget + (4.95 - bpTarget) * frac + jitter(0.02);
      bc = residualBc + (initBc - residualBc) * Math.exp(-s / tau) + jitter(0.01);
      fp = 5.95 + jitter(0.05);
      cr = 4.98 + jitter(0.02);
      pushRow(t, 'BRAKE_RELEASE');
      t += 1000;
    }
    // If residual binding, hold residual pressure for 150s
    if (residualBc > 0.1) {
      for (let s = 0; s < 150 && t < TELEMETRY_END_MS; s++) {
        bp = 4.95 + jitter(0.02);
        bc = residualBc + jitter(0.02);
        fp = 5.95 + jitter(0.05);
        cr = 4.98 + jitter(0.02);
        pushRow(t, 'RESIDUAL_BRAKE_ANOMALY');
        t += 1000;
      }
      bc = 0.03;
    }
  };

  // Helper: Emergency brake (rapid BP reduction >= 4.5 -> <= 1.0 within 10s)
  const runEmergencyBrake = () => {
    for (let s = 0; s < 8 && t < TELEMETRY_END_MS; s++) {
      bp = 4.9 - (4.1 * (s + 1)) / 8 + jitter(0.03);
      bc = s < 2 ? 0.05 : Math.min(3.8, (s - 1) * 0.6) + jitter(0.03);
      fp = 5.85 + jitter(0.05);
      cr = 4.95 + jitter(0.02);
      pushRow(t, 'RAPID_BP_REDUCTION');
      t += 1000;
    }
    for (let s = 0; s < 40 && t < TELEMETRY_END_MS; s++) {
      bp = 0.8 + (4.15 * (s + 1)) / 40 + jitter(0.03);
      bc = 0.03 + 3.6 * Math.exp(-s / 14) + jitter(0.02);
      fp = 5.90 + jitter(0.05);
      cr = 4.96 + jitter(0.02);
      pushRow(t, 'POST_RELEASE_SETTLING');
      t += 1000;
    }
  };

  // Helper: CR Overcharging (> 6.5 bar)
  const runCrOvercharge = () => {
    for (let s = 0; s < 90 && t < TELEMETRY_END_MS; s++) {
      bp = 4.98 + jitter(0.02);
      fp = 6.05 + jitter(0.04);
      cr = 6.65 + jitter(0.05);
      bc = 0.03 + jitter(0.02);
      pushRow(t, 'CR_OVERCHARGING');
      t += 1000;
    }
  };

  // Initial charging
  for (let s = 0; s < 20 && t < TELEMETRY_END_MS; s++) {
    bp = 3.2 + (1.75 * (s + 1)) / 20;
    fp = 4.5 + (1.45 * (s + 1)) / 20;
    cr = 3.2 + (1.78 * (s + 1)) / 20;
    bc = 0.02;
    pushRow(t, 'INITIAL_CHARGING');
    t += 1000;
  }

  let cycle = 0;
  let emergencyCount = 0;
  let bindingCount = 0;
  let residualCount = 0;
  let suspectedCount = 0;

  while (t < TELEMETRY_END_MS) {
    runReleased(3600 * 6); // 6 hours steady released
    if (t >= TELEMETRY_END_MS) break;

    cycle++;
    if (emergencyCount < 3 && cycle % 90 === 0) {
      emergencyCount++;
      runEmergencyBrake();
    } else if (bindingCount < 6 && cycle % 45 === 0) {
      bindingCount++;
      // Full brake binding (BC > 0.6 for >= 120s while BP >= 4.8)
      runBrakeCycle({ bpDrop: 1.5, targetBc: 3.2, holdSec: 45, residualBc: 1.2 });
    } else if (residualCount < 4 && cycle % 55 === 0) {
      residualCount++;
      // Residual brake pressure anomaly (0.45 bar, not Brake Binding)
      runBrakeCycle({ bpDrop: 1.0, targetBc: 2.4, holdSec: 30, residualBc: 0.48 });
    } else if (suspectedCount < 4 && cycle % 35 === 0) {
      suspectedCount++;
      // Suspected brake binding (short 60s hold with BC > 0.6 after BP >= 4.8)
      runBrakeCycle({ bpDrop: 1.1, targetBc: 2.5, holdSec: 25, tau: 35, residualBc: 0.03 });
    } else if (cycle % 60 === 0) {
      runCrOvercharge();
    } else if (cycle % 50 === 0) {
      runBrakeCycle({ bpDrop: 1.1, targetBc: 2.5, holdSec: 40, dvDefect: true });
    } else {
      // Normal partial / service / full brake application
      const intensity = rng();
      const bpDrop = intensity < 0.33 ? 0.6 : intensity < 0.66 ? 1.0 : 1.5;
      const targetBc = intensity < 0.33 ? 1.5 : intensity < 0.66 ? 2.5 : 3.5;
      runBrakeCycle({ bpDrop, targetBc, holdSec: 20 + Math.floor(rng() * 40) });
    }
  }

  return rows;
}

if (process.argv.includes('--seed-db')) {
  // Load .env.local
  const envPath = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([^#=]+)=(.*)$/);
      if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
  const url = process.env.OLD_SUPABASE_URL;
  const key = process.env.OLD_SUPABASE_SERVICE_ROLE_KEY || process.env.OLD_SUPABASE_ANON_KEY;
  if (!url || !key) {
    console.error('Missing OLD_SUPABASE_URL or key in .env.local');
    process.exit(1);
  }
  const supabase = createClient(url, key);
  const rows = generateSimRows();
  console.log(`Generated ${rows.length} simulation rows for ${DEVICE_ID} (${SIM_VERSION}).`);

  const BATCH = 1000;
  for (let i = 0; i < rows.length; i += BATCH) {
    const { error } = await supabase.from('bpc_pressure_sim').insert(rows.slice(i, i + BATCH));
    if (error) {
      console.error(`Insert failed at batch ${i}:`, error.message);
      process.exit(1);
    }
  }
  console.log('Successfully seeded bpc_pressure_sim in Supabase.');
}
