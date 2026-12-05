import 'dart:convert';

class SduiDashboardCard {
  final String id;
  final String title;
  final String valueKey;
  final String? staticValue;
  final String icon;
  final String colorHex;
  final bool showTextInColor;
  final String? route;
  final String? dynamicModuleKey;
  final String? webUrl;
  final String? moduleKey;
  final List<String> divisions;
  final List<int> roles;
  final int order;

  const SduiDashboardCard({
    required this.id,
    required this.title,
    required this.valueKey,
    this.staticValue,
    required this.icon,
    required this.colorHex,
    this.showTextInColor = false,
    this.route,
    this.dynamicModuleKey,
    this.webUrl,
    this.moduleKey,
    this.divisions = const [],
    this.roles = const [],
    this.order = 0,
  });

  factory SduiDashboardCard.fromJson(Map<String, dynamic> json) {
    return SduiDashboardCard(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? '').toString(),
      valueKey: (json['valueKey'] ?? '').toString(),
      staticValue: json['staticValue']?.toString(),
      icon: (json['icon'] ?? 'widgets').toString(),
      colorHex: (json['colorHex'] ?? '#2196F3').toString(),
      showTextInColor: json['showTextInColor'] == true,
      route: json['route']?.toString(),
      dynamicModuleKey: json['dynamicModuleKey']?.toString(),
      webUrl: json['webUrl']?.toString(),
      moduleKey: json['moduleKey']?.toString(),
      divisions: (json['divisions'] is List)
          ? (json['divisions'] as List).map((e) => e.toString()).toList()
          : const [],
      roles: (json['roles'] is List)
          ? (json['roles'] as List)
              .map((e) => int.tryParse(e.toString()))
              .whereType<int>()
              .toList()
          : const [],
      order: int.tryParse((json['order'] ?? 0).toString()) ?? 0,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'title': title,
        'valueKey': valueKey,
        if (staticValue != null) 'staticValue': staticValue,
        'icon': icon,
        'colorHex': colorHex,
        'showTextInColor': showTextInColor,
        if (route != null) 'route': route,
        if (dynamicModuleKey != null) 'dynamicModuleKey': dynamicModuleKey,
        if (webUrl != null) 'webUrl': webUrl,
        if (moduleKey != null) 'moduleKey': moduleKey,
        'divisions': divisions,
        'roles': roles,
        'order': order,
      };
}

class SduiBanner {
  final String id;
  final String title;
  final String subtitle;
  final String colorHex;
  final String icon;
  final String? route;
  final String? dynamicModuleKey;
  final String? webUrl;
  final List<String> divisions;
  final List<int> roles;

  const SduiBanner({
    required this.id,
    required this.title,
    required this.subtitle,
    this.colorHex = '#0F2A5C',
    this.icon = 'info',
    this.route,
    this.dynamicModuleKey,
    this.webUrl,
    this.divisions = const [],
    this.roles = const [],
  });

  factory SduiBanner.fromJson(Map<String, dynamic> json) {
    return SduiBanner(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? '').toString(),
      subtitle: (json['subtitle'] ?? '').toString(),
      colorHex: (json['colorHex'] ?? '#0F2A5C').toString(),
      icon: (json['icon'] ?? 'info').toString(),
      route: json['route']?.toString(),
      dynamicModuleKey: json['dynamicModuleKey']?.toString(),
      webUrl: json['webUrl']?.toString(),
      divisions: (json['divisions'] is List)
          ? (json['divisions'] as List).map((e) => e.toString()).toList()
          : const [],
      roles: (json['roles'] is List)
          ? (json['roles'] as List)
              .map((e) => int.tryParse(e.toString()))
              .whereType<int>()
              .toList()
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'title': title,
        'subtitle': subtitle,
        'colorHex': colorHex,
        'icon': icon,
        if (route != null) 'route': route,
        if (dynamicModuleKey != null) 'dynamicModuleKey': dynamicModuleKey,
        if (webUrl != null) 'webUrl': webUrl,
        'divisions': divisions,
        'roles': roles,
      };
}

class SduiExtraMenuItem {
  final String key;
  final String title;
  final String section;
  final String icon;
  final String targetType; // 'native' | 'dynamic_module' | 'web'
  final String target;
  final String? badge;
  final List<String> divisions;
  final List<int> roles;

  const SduiExtraMenuItem({
    required this.key,
    required this.title,
    this.section = 'Reports & Alerts',
    this.icon = 'auto_awesome',
    required this.targetType,
    required this.target,
    this.badge,
    this.divisions = const [],
    this.roles = const [],
  });

  factory SduiExtraMenuItem.fromJson(Map<String, dynamic> json) {
    return SduiExtraMenuItem(
      key: (json['key'] ?? json['title'] ?? '').toString(),
      title: (json['title'] ?? '').toString(),
      section: (json['section'] ?? 'Reports & Alerts').toString(),
      icon: (json['icon'] ?? 'auto_awesome').toString(),
      targetType: (json['targetType'] ?? 'dynamic_module').toString(),
      target: (json['target'] ?? '').toString(),
      badge: json['badge']?.toString(),
      divisions: (json['divisions'] is List)
          ? (json['divisions'] as List).map((e) => e.toString()).toList()
          : const [],
      roles: (json['roles'] is List)
          ? (json['roles'] as List)
              .map((e) => int.tryParse(e.toString()))
              .whereType<int>()
              .toList()
          : const [],
    );
  }

  Map<String, dynamic> toJson() => {
        'key': key,
        'title': title,
        'section': section,
        'icon': icon,
        'targetType': targetType,
        'target': target,
        if (badge != null) 'badge': badge,
        'divisions': divisions,
        'roles': roles,
      };
}

class SduiConfig {
  final int schemaVersion;
  final List<SduiDashboardCard> dashboardCards;
  final List<SduiBanner> dashboardBanners;
  final Map<String, dynamic> extraCounts;
  final List<SduiExtraMenuItem> extraMenuItems;
  final Set<String> hiddenDrawerKeys;

  const SduiConfig({
    this.schemaVersion = 1,
    required this.dashboardCards,
    this.dashboardBanners = const [],
    this.extraCounts = const {},
    this.extraMenuItems = const [],
    this.hiddenDrawerKeys = const {},
  });

  static const List<SduiDashboardCard> defaultDashboardCards = [
    SduiDashboardCard(id: 'total_trains', title: 'Total Trains', valueKey: 'totalTrains', icon: 'train', colorHex: '#2196F3', order: 1),
    SduiDashboardCard(id: 'smart_coaches', title: 'Smart Coaches', valueKey: 'smartCoaches', icon: 'directions_bus', colorHex: '#9C27B0', route: '/coach_dashboard', order: 2),
    SduiDashboardCard(id: 'active_devices', title: 'Active Devices', valueKey: 'activeDevices', icon: 'devices', colorHex: '#4CAF50', order: 3),
    SduiDashboardCard(id: 'active_sensors', title: 'Active Sensors', valueKey: 'activeSensors', icon: 'sensors', colorHex: '#009688', order: 4),
    SduiDashboardCard(id: 'acp_deployed', title: 'ACP Monitoring', valueKey: 'acpDeployed', icon: 'security', colorHex: '#3F51B5', route: '/acp_monitoring', moduleKey: 'acp', order: 5),
    SduiDashboardCard(id: 'critical_alerts', title: 'Critical Alerts', valueKey: 'criticalAlerts', icon: 'error', colorHex: '#F44336', showTextInColor: true, route: '/alerts', order: 6),
    SduiDashboardCard(id: 'warnings', title: 'Warnings', valueKey: 'warnings', icon: 'warning_amber', colorHex: '#FF9800', showTextInColor: true, route: '/alerts', order: 7),
    SduiDashboardCard(id: 'moderate', title: 'Moderate', valueKey: 'moderate', icon: 'error_outline', colorHex: '#C0AF6A', showTextInColor: true, route: '/alerts', order: 8),
    SduiDashboardCard(id: 'normal_state', title: 'Normal State', valueKey: 'normalState', icon: 'check_circle_outline', colorHex: '#4CAF50', showTextInColor: true, order: 9),
  ];

  factory SduiConfig.defaults() => const SduiConfig(
        schemaVersion: 1,
        dashboardCards: defaultDashboardCards,
      );

  factory SduiConfig.fromJson(Map<String, dynamic> json) {
    final cardsRaw = json['dashboardCards'];
    final cards = (cardsRaw is List && cardsRaw.isNotEmpty)
        ? cardsRaw
            .whereType<Map>()
            .map((e) => SduiDashboardCard.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : defaultDashboardCards;
    cards.sort((a, b) => a.order.compareTo(b.order));

    final bannersRaw = json['dashboardBanners'];
    final banners = (bannersRaw is List)
        ? bannersRaw
            .whereType<Map>()
            .map((e) => SduiBanner.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : <SduiBanner>[];

    final menuRaw = json['extraMenuItems'];
    final extraMenu = (menuRaw is List)
        ? menuRaw
            .whereType<Map>()
            .map((e) => SduiExtraMenuItem.fromJson(Map<String, dynamic>.from(e)))
            .where((item) => item.title.isNotEmpty && item.target.isNotEmpty)
            .toList()
        : <SduiExtraMenuItem>[];

    final hiddenRaw = json['hiddenDrawerKeys'];
    final hidden = (hiddenRaw is List)
        ? hiddenRaw.map((e) => e.toString().toLowerCase()).toSet()
        : <String>{};

    final extraCountsRaw = json['extraCounts'];
    final extraCounts = extraCountsRaw is Map
        ? Map<String, dynamic>.from(extraCountsRaw)
        : <String, dynamic>{};

    return SduiConfig(
      schemaVersion: int.tryParse((json['schemaVersion'] ?? 1).toString()) ?? 1,
      dashboardCards: cards,
      dashboardBanners: banners,
      extraCounts: extraCounts,
      extraMenuItems: extraMenu,
      hiddenDrawerKeys: hidden,
    );
  }

  String encode() => jsonEncode({
        'schemaVersion': schemaVersion,
        'dashboardCards': dashboardCards.map((c) => c.toJson()).toList(),
        'dashboardBanners': dashboardBanners.map((b) => b.toJson()).toList(),
        'extraCounts': extraCounts,
        'extraMenuItems': extraMenuItems.map((m) => m.toJson()).toList(),
        'hiddenDrawerKeys': hiddenDrawerKeys.toList(),
      });

  static bool matchesScope({
    required List<String> divisions,
    required List<int> roles,
    String? userDivision,
    int? userRoleId,
  }) {
    if (roles.isNotEmpty && (userRoleId == null || !roles.contains(userRoleId))) {
      return false;
    }
    if (divisions.isNotEmpty) {
      if (userRoleId == 1) return true; // Master sees all
      if (userDivision == null || userDivision.trim().isEmpty) return false;
      final normalized = userDivision.trim().toLowerCase();
      final matched = divisions.any(
        (d) => normalized.startsWith(d.trim().toLowerCase()),
      );
      if (!matched) return false;
    }
    return true;
  }
}
