const supabaseAdmin = require('../config/supabaseAdmin');
const { successResponse, errorResponse } = require('../utils/response');

const DEFAULT_DIVISION_MODULES = {
  Danapur: ['acp', 'hot_axle_section2', 'bc_pressure', 'sensor_config'],
  Nagpur: ['brake_binding', 'hot_axle_section1', 'sensor_config', 'odour'],
  Howrah: ['brake_binding'],
  Kolkata: ['brake_binding'],
  'South Eastern': ['brake_binding'],
  Jaipur: ['brake_binding'],
};

const DEFAULT_DASHBOARD_CARDS = [
  { id: 'total_trains', title: 'Total Trains', valueKey: 'totalTrains', icon: 'train', colorHex: '#2196F3', showTextInColor: false, order: 1 },
  { id: 'smart_coaches', title: 'Smart Coaches', valueKey: 'smartCoaches', icon: 'directions_bus', colorHex: '#9C27B0', showTextInColor: false, route: '/coach_dashboard', order: 2 },
  { id: 'active_devices', title: 'Active Devices', valueKey: 'activeDevices', icon: 'devices', colorHex: '#4CAF50', showTextInColor: false, order: 3 },
  { id: 'active_sensors', title: 'Active Sensors', valueKey: 'activeSensors', icon: 'sensors', colorHex: '#009688', showTextInColor: false, order: 4 },
  { id: 'acp_deployed', title: 'ACP Monitoring', valueKey: 'acpDeployed', icon: 'security', colorHex: '#3F51B5', showTextInColor: false, route: '/acp_monitoring', moduleKey: 'acp', order: 5 },
  { id: 'critical_alerts', title: 'Critical Alerts', valueKey: 'criticalAlerts', icon: 'error', colorHex: '#F44336', showTextInColor: true, route: '/alerts', order: 6 },
  { id: 'warnings', title: 'Warnings', valueKey: 'warnings', icon: 'warning_amber', colorHex: '#FF9800', showTextInColor: true, route: '/alerts', order: 7 },
  { id: 'moderate', title: 'Moderate', valueKey: 'moderate', icon: 'error_outline', colorHex: '#C0AF6A', showTextInColor: true, route: '/alerts', order: 8 },
  { id: 'normal_state', title: 'Normal State', valueKey: 'normalState', icon: 'check_circle_outline', colorHex: '#4CAF50', showTextInColor: true, order: 9 },
];

const DEFAULT_UI_CONFIG = {
  schemaVersion: 1,
  divisionModules: DEFAULT_DIVISION_MODULES,
  dashboardCards: DEFAULT_DASHBOARD_CARDS,
  dashboardBanners: [],
  extraCounts: {},
  // Extra drawer items/sections can be pushed here at any time without replacing core menu items.
  extraMenuItems: [],
  hiddenDrawerKeys: [],
  dynamicModules: {},
};

async function loadRemoteOverrides() {
  let overrides = {};

  if (process.env.UI_CONFIG_JSON) {
    try {
      const parsed = JSON.parse(process.env.UI_CONFIG_JSON);
      if (parsed && typeof parsed === 'object') {
        overrides = parsed;
      }
    } catch (err) {
      console.error('Invalid UI_CONFIG_JSON:', err.message);
    }
  }

  // Optional Supabase-backed config table (`app_ui_config`); silently ignored if absent.
  try {
    const { data, error } = await supabaseAdmin
      .from('app_ui_config')
      .select('config_json')
      .eq('is_active', true)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!error && data && data.config_json && typeof data.config_json === 'object') {
      overrides = { ...overrides, ...data.config_json };
    }
  } catch (_) {
    // Table may not exist yet; defaults remain active.
  }

  return overrides;
}

exports.getUiConfig = async (req, res) => {
  try {
    const overrides = await loadRemoteOverrides();
    const merged = {
      ...DEFAULT_UI_CONFIG,
      ...overrides,
      divisionModules: {
        ...DEFAULT_DIVISION_MODULES,
        ...(overrides.divisionModules || {}),
      },
      dashboardCards: Array.isArray(overrides.dashboardCards) && overrides.dashboardCards.length > 0
        ? overrides.dashboardCards
        : DEFAULT_DASHBOARD_CARDS,
      dashboardBanners: Array.isArray(overrides.dashboardBanners)
        ? overrides.dashboardBanners
        : [],
      extraCounts: overrides.extraCounts && typeof overrides.extraCounts === 'object'
        ? overrides.extraCounts
        : {},
      extraMenuItems: Array.isArray(overrides.extraMenuItems)
        ? overrides.extraMenuItems
        : [],
      hiddenDrawerKeys: Array.isArray(overrides.hiddenDrawerKeys)
        ? overrides.hiddenDrawerKeys
        : [],
      dynamicModules: overrides.dynamicModules && typeof overrides.dynamicModules === 'object'
        ? overrides.dynamicModules
        : {},
    };

    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...merged });
  } catch (error) {
    return errorResponse(res, error.message || 'Failed to load UI config', 500);
  }
};

exports.getDynamicModuleData = async (req, res) => {
  try {
    const moduleKey = String(req.params.moduleKey || '').trim();
    if (!moduleKey) {
      return errorResponse(res, 'moduleKey is required', 400);
    }

    const overrides = await loadRemoteOverrides();
    const configured = overrides.dynamicModules?.[moduleKey];

    // Optional per-module table (`app_ui_modules`) lookup if configured in Supabase.
    try {
      const { data, error } = await supabaseAdmin
        .from('app_ui_modules')
        .select('title, subtitle, payload_json')
        .eq('module_key', moduleKey)
        .eq('is_active', true)
        .maybeSingle();

      if (!error && data && data.payload_json) {
        return successResponse(res, 'Dynamic module loaded', {
          moduleKey,
          title: data.title || configured?.title || moduleKey,
          subtitle: data.subtitle || configured?.subtitle || '',
          ...data.payload_json,
        });
      }
    } catch (_) {
      // Optional table absent — fall back to configured payload or built-in sample.
    }

    if (configured && Array.isArray(configured.blocks)) {
      return successResponse(res, 'Dynamic module loaded', {
        moduleKey,
        title: configured.title || moduleKey,
        subtitle: configured.subtitle || '',
        exportUrl: configured.exportUrl || null,
        filters: configured.filters || [],
        blocks: configured.blocks,
      });
    }

    // Built-in fallback view for live verification
    return successResponse(res, 'Dynamic module loaded', {
      moduleKey,
      title: configured?.title || 'Live Module Overview',
      subtitle: req.user?.division_name
        ? `Division: ${req.user.division_name}`
        : 'Server-Driven IoT Module',
      blocks: [
        {
          type: 'info_banner',
          title: 'Backend-Driven Module Active',
          body: `Module "${moduleKey}" is powered dynamically by /smart_coach_api/api/modules/${moduleKey}.`,
          colorHex: '#0F2A5C',
          icon: 'auto_awesome',
        },
      ],
    });
  } catch (error) {
    return errorResponse(res, error.message || 'Failed to load dynamic module', 500);
  }
};
