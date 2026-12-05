import 'package:flutter/material.dart';

/// Maps backend-provided icon and color strings to bundled Material assets.
class SduiIconRegistry {
  static const Map<String, IconData> _icons = {
    'train': Icons.train,
    'directions_bus': Icons.directions_bus,
    'devices': Icons.devices,
    'sensors': Icons.sensors,
    'security': Icons.security,
    'error': Icons.error,
    'warning_amber': Icons.warning_amber,
    'error_outline': Icons.error_outline,
    'check_circle_outline': Icons.check_circle_outline,
    'air': Icons.air,
    'thermostat': Icons.thermostat,
    'water_drop': Icons.water_drop,
    'local_gas_station': Icons.local_gas_station,
    'speed': Icons.speed,
    'analytics': Icons.analytics_outlined,
    'assessment': Icons.assessment,
    'notifications': Icons.notifications_active_outlined,
    'build': Icons.build_outlined,
    'dashboard': Icons.dashboard_customize_outlined,
    'web': Icons.public,
    'auto_awesome': Icons.auto_awesome,
    'bolt': Icons.bolt,
    'health_and_safety': Icons.health_and_safety_outlined,
    'settings': Icons.settings_input_component_outlined,
    'support_agent': Icons.support_agent,
    'info': Icons.info_outline,
    'timeline': Icons.timeline,
    'list': Icons.list_alt,
  };

  static IconData iconFor(String? key, {IconData fallback = Icons.widgets_outlined}) {
    if (key == null || key.trim().isEmpty) return fallback;
    return _icons[key.trim().toLowerCase()] ?? fallback;
  }

  static Color colorFromHex(String? hex, {Color fallback = const Color(0xFF0F2A5C)}) {
    if (hex == null || hex.trim().isEmpty) return fallback;
    final cleaned = hex.trim().replaceFirst('#', '');
    if (cleaned.length == 6) {
      final parsed = int.tryParse('FF$cleaned', radix: 16);
      if (parsed != null) return Color(parsed);
    } else if (cleaned.length == 8) {
      final parsed = int.tryParse(cleaned, radix: 16);
      if (parsed != null) return Color(parsed);
    }
    return fallback;
  }
}
