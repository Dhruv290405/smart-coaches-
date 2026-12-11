-- Separate simulation table for 3-month RTABMS historical pneumatic dataset
CREATE TABLE IF NOT EXISTS public.bpc_pressure_sim (
  id BIGSERIAL PRIMARY KEY,
  device_id TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL,
  bp NUMERIC(5,2) NOT NULL,
  bc NUMERIC(5,2) NOT NULL,
  fp NUMERIC(5,2) NOT NULL,
  cr NUMERIC(5,2) NOT NULL,
  state TEXT NOT NULL,
  sim_version TEXT NOT NULL DEFAULT 'rtabms-sim-v1.0'
);

CREATE INDEX IF NOT EXISTS idx_bpc_pressure_sim_device_ts
  ON public.bpc_pressure_sim (device_id, timestamp);
