// Module + device metadata shared by the page and the API. No secrets here.
export const MAX_RANGE_DAYS = 366;

export const MODULES = {
  brakeBinding: {
    label: 'Brake Binding',
    title: 'Brake Binding Report',
    location: 'Jaipur Division',
    istLabelled: true,
    devices: [
      { id: 'SCBB-SIM-01', label: 'Jaipur - Coach S3 - SCBB-SIM-01 (3-Month Sim)', coach: 'S3', train: '19711', location: 'Jaipur Division' },
      { id: 'Raspberry4_6', label: 'Jaipur - Coach S3 - SCBB-JP-01 - Train 19711', coach: 'S3', train: '19711', location: 'Jaipur Division' },
      { id: 'Raspberry4_5', label: 'Jaipur - Coach B2 - SCBB-JP-02 - Train 12345', coach: 'B2', train: '12345', location: 'Jaipur Division' },
      { id: 'Raspberry4_7', label: 'Nagpur - Coach LWSCZ-AC - SCBB-NP-03 - Train 1207069', coach: 'LWSCZ-AC', train: '1207069', location: 'Nagpur Division' },
      { id: 'Raspberry4_2', label: 'Howrah - Coach S3 - SCBB-HW-04 - Train 12273', coach: 'S3', train: '12273', location: 'Howrah Division' },
      { id: 'Raspberry4_3', label: 'Howrah - Coach D3 - SCBB-HW-05 - Train 13009', coach: 'D3', train: '13009', location: 'Howrah Division' },
      { id: 'Raspberry5_5', label: 'Howrah - Coach S5 - SCBB-HW-06 - Train 12273', coach: 'S5', train: '12273', location: 'Howrah Division' },
      { id: 'Raspberry4_8', label: 'Mumbai - Coach B2 - SCBB-MB-07 - Train 240697', coach: 'B2', train: '240697', location: 'Mumbai Division' },
    ],
    cards: [
      { key: 'brakeBinding', label: 'Brake Binding' },
      { key: 'residualBinding', label: 'Residual Brake Binding' },
      { key: 'suspectedBinding', label: 'Suspected Brake Binding' },
      { key: 'severeBinding', label: 'Severe Binding' },
      { key: 'crOvercharge', label: 'CR Overcharge' },
      { key: 'dvBcDefect', label: 'DV BC Defect' },
      { key: 'emergencyBrake', label: 'Emergency Brake' },
    ],
    logic: [
      'Brake Binding: BP is back at or above 4.8 bar (brakes released) but BC stays above 0.6 bar continuously for 120 s or more. One continuous run is one alert.',
      'Residual Brake Binding: BP is at or above 4.8 bar and BC stays between 0.4 and 0.6 bar continuously for 120 s or more (classified as Residual Brake Binding, not Brake Binding).',
      'Suspected Brake Binding: BP is at or above 4.8 bar and BC stays above 0.6 bar continuously for 30 s to 119 s.',
      'Severe Binding: a Brake Binding incident where BC reaches the full 3.0 bar and the binding lasts 300 s or more.',
      'CR Overcharge: CR above 6.5 bar. One continuous run is one alert.',
      'DV BC Defect: 30 s after a service application has dropped BP by 0.6 bar or more, BC is below half of the expected value, min(3.0, 2.92 x BP drop). The application must start from at least 3 released readings (BP 4.5 bar or more, BC 0.4 bar or less) in the same continuous run of readings - BP charging up after the device was switched off is not a brake application.',
      'Emergency Brake: BP falls from 4.5 bar or more to 1.0 bar or less within 10 s.',
      'Single-reading spikes are ignored: before the rules are applied, each BP, BC and CR value is replaced by the middle value of itself and the readings just before and after it (when both are within 60 s). A one-reading glitch such as BP 5 -> 0 -> 5 cannot raise an alert; a real, sustained change is unaffected.',
      'A gap of more than 60 s in the readings ends any running incident.',
      'Readings where BP, BC, FP and CR are all 0 (sensor off) are left out of the analysis.',
    ],
  },
  badOdour: {
    label: 'Bad Odour',
    title: 'Bad Odour Report',
    location: 'Nagpur Division',
    istLabelled: false,
    devices: [
      { id: 'BODR_01', label: 'BODR_01 - COACH_01 (LWCZAC) - Train 12070/69', coach: 'LWCZAC (COACH_01)', train: '12070/69' },
      { id: 'BODR_02', label: 'BODR_02 - COACH_02 (LWCZAC) - Train 12070/69', coach: 'LWCZAC (COACH_02)', train: '12070/69' },
      { id: 'BODR_03', label: 'BODR_03 - COACH_03 (LWCZAC) - Train 12070/69', coach: 'LWCZAC (COACH_03)', train: '12070/69' },
    ],
    cards: [
      { key: 'criticalEpisodes', label: 'Bad Odour Alerts (Critical)' },
      { key: 'nh3Over', label: 'NH3 > 10 ppm (readings)' },
      { key: 'ch4Over', label: 'CH4 > 15 ppm (readings)' },
      { key: 'h2sOver', label: 'H2S > 5 ppm (readings)' },
    ],
    logic: [
      'Critical (Bad Odour Alert): VOC index 250 or above (Hygiene Score 20% or lower).',
      'One alert is raised when the reading crosses into Critical and stays open until VOC falls back below 250. Readings that stay Critical do not raise new alerts.',
      'Gas limits tracked for display: NH3 above 10 ppm, CH4 above 15 ppm, H2S above 5 ppm (counted as readings).',
    ],
  },
  acp: {
    label: 'ACP (Alarm Chain Pulling)',
    title: 'ACP Monitoring Report',
    location: 'Danapur Division',
    istLabelled: false,
    devices: Array.from({ length: 8 }, (_, i) => ({ id: `VASP ACP Train ${i + 1}`, label: `VASP ACP Train ${i + 1}`, coach: 'All ACP coaches', train: `VASP ACP Train ${i + 1}` })),
    cards: [
      { key: 'chainPullAlerts', label: 'ACP Alerts (Chain Pulls)' },
      { key: 'coachesTriggered', label: 'Coaches with Alerts' },
      { key: 'coachesMonitored', label: 'Coaches Monitored' },
    ],
    logic: [
      'The ACP device keeps its chain-pull count latched (it does not reset to 0), so an unchanged count is not a new event.',
      'An alert is raised only when a coach\'s count rises above its previous value - one rise is one chain pull.',
      'The first reading of each coach in the selected range only sets its starting count and never raises an alert.',
      'Only METRICS messages are used. Coach 205063 is excluded, as in the live alert system.',
    ],
  },
  hotAxle: {
    label: 'Hot Axle (HAMS)',
    title: 'Hot Axle Monitoring Report',
    location: 'Nagpur Division - Section 1',
    istLabelled: false,
    devices: [
      { id: 'HAMS-M1-001', master: 'HAMS-M1-001', label: 'All axle sensors - Master HAMS-M1-001 - Coach LWSCZ-AC - Train 1207069', coach: 'LWSCZ-AC', train: '1207069' },
      ...['HAMS003', 'HAMS008', 'HAMS004', 'HAMS009', 'HAMS007', 'HAMS001'].map((s) => ({
        id: `HAMS-M1-001:${s}`, master: 'HAMS-M1-001', sensor: s,
        label: `Axle sensor ${s} - Master HAMS-M1-001 - Coach LWSCZ-AC - Train 1207069`, coach: 'LWSCZ-AC', train: '1207069',
      })),
    ],
    cards: [
      { key: 'criticalAlerts', label: 'Hot Axle Alerts (Critical)' },
      { key: 'warningEpisodes', label: 'Temperature Increasing (Warning)' },
      { key: 'normalReadings', label: 'Normal Readings' },
      { key: 'maxTemp', label: 'Max Temperature (C)' },
    ],
    logic: [
      'The HAMS master unit relays several axle-box temperature sensors (HAMS003, HAMS008, ...). Each sensor is analysed on its own.',
      'The sensor classifies each axle bearing reading as Normal, Increasing (warning) or Critical.',
      'Consecutive non-Normal readings of the same level from the same sensor (less than 1 hour apart) are one event, raised once and cleared when that sensor returns to Normal.',
    ],
  },
};

export function findDevice(moduleKey, deviceId) {
  const m = MODULES[moduleKey];
  return m ? m.devices.find((d) => d.id === deviceId) : null;
}
