class DynamicModuleResponse {
  final String moduleKey;
  final String title;
  final String subtitle;
  final String? exportUrl;
  final List<DynamicFilterOption> filters;
  final List<DynamicBlock> blocks;

  const DynamicModuleResponse({
    required this.moduleKey,
    required this.title,
    this.subtitle = '',
    this.exportUrl,
    this.filters = const [],
    this.blocks = const [],
  });

  factory DynamicModuleResponse.fromJson(
    Map<String, dynamic> json,
    String fallbackKey,
  ) {
    final payload = json['data'] is Map<String, dynamic>
        ? json['data'] as Map<String, dynamic>
        : json;

    final rawFilters = payload['filters'];
    final filters = (rawFilters is List)
        ? rawFilters
            .whereType<Map>()
            .map((e) => DynamicFilterOption.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : <DynamicFilterOption>[];

    final rawBlocks = payload['blocks'];
    final blocks = (rawBlocks is List)
        ? rawBlocks
            .whereType<Map>()
            .map((e) => DynamicBlock.fromJson(Map<String, dynamic>.from(e)))
            .toList()
        : <DynamicBlock>[];

    return DynamicModuleResponse(
      moduleKey: (payload['moduleKey'] ?? fallbackKey).toString(),
      title: (payload['title'] ?? fallbackKey).toString(),
      subtitle: (payload['subtitle'] ?? '').toString(),
      exportUrl: payload['exportUrl']?.toString(),
      filters: filters,
      blocks: blocks,
    );
  }
}

class DynamicFilterOption {
  final String key;
  final String label;
  final String? value;

  const DynamicFilterOption({
    required this.key,
    required this.label,
    this.value,
  });

  factory DynamicFilterOption.fromJson(Map<String, dynamic> json) {
    return DynamicFilterOption(
      key: (json['key'] ?? 'filter').toString(),
      label: (json['label'] ?? '').toString(),
      value: json['value']?.toString(),
    );
  }
}

class DynamicBlock {
  final String type; // summary_grid | gauge_grid | entity_list | line_chart | info_banner
  final String title;
  final String body;
  final String colorHex;
  final String icon;
  final String? unit;
  final List<DynamicKpiItem> items;
  final List<DynamicGaugeItem> gauges;
  final List<DynamicEntityItem> entities;
  final List<DynamicChartSeries> series;
  final List<String> xLabels;

  const DynamicBlock({
    required this.type,
    this.title = '',
    this.body = '',
    this.colorHex = '#0F2A5C',
    this.icon = 'info',
    this.unit,
    this.items = const [],
    this.gauges = const [],
    this.entities = const [],
    this.series = const [],
    this.xLabels = const [],
  });

  factory DynamicBlock.fromJson(Map<String, dynamic> json) {
    return DynamicBlock(
      type: (json['type'] ?? 'info_banner').toString(),
      title: (json['title'] ?? '').toString(),
      body: (json['body'] ?? '').toString(),
      colorHex: (json['colorHex'] ?? '#0F2A5C').toString(),
      icon: (json['icon'] ?? 'info').toString(),
      unit: json['unit']?.toString(),
      items: (json['items'] is List)
          ? (json['items'] as List)
              .whereType<Map>()
              .map((e) => DynamicKpiItem.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : const [],
      gauges: (json['gauges'] is List)
          ? (json['gauges'] as List)
              .whereType<Map>()
              .map((e) => DynamicGaugeItem.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : const [],
      entities: (json['entities'] is List)
          ? (json['entities'] as List)
              .whereType<Map>()
              .map((e) => DynamicEntityItem.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : const [],
      series: (json['series'] is List)
          ? (json['series'] as List)
              .whereType<Map>()
              .map((e) => DynamicChartSeries.fromJson(Map<String, dynamic>.from(e)))
              .toList()
          : const [],
      xLabels: (json['xLabels'] is List)
          ? (json['xLabels'] as List).map((e) => e.toString()).toList()
          : const [],
    );
  }
}

class DynamicKpiItem {
  final String title;
  final String value;
  final String icon;
  final String colorHex;

  const DynamicKpiItem({
    required this.title,
    required this.value,
    this.icon = 'analytics',
    this.colorHex = '#2563EB',
  });

  factory DynamicKpiItem.fromJson(Map<String, dynamic> json) {
    return DynamicKpiItem(
      title: (json['title'] ?? '').toString(),
      value: (json['value'] ?? '0').toString(),
      icon: (json['icon'] ?? 'analytics').toString(),
      colorHex: (json['colorHex'] ?? '#2563EB').toString(),
    );
  }
}

class DynamicGaugeItem {
  final String label;
  final double value;
  final double min;
  final double max;
  final String unit;
  final String status;
  final String colorHex;

  const DynamicGaugeItem({
    required this.label,
    required this.value,
    this.min = 0,
    this.max = 100,
    this.unit = '',
    this.status = 'NORMAL',
    this.colorHex = '#15803D',
  });

  factory DynamicGaugeItem.fromJson(Map<String, dynamic> json) {
    return DynamicGaugeItem(
      label: (json['label'] ?? '').toString(),
      value: double.tryParse((json['value'] ?? 0).toString()) ?? 0,
      min: double.tryParse((json['min'] ?? 0).toString()) ?? 0,
      max: double.tryParse((json['max'] ?? 100).toString()) ?? 100,
      unit: (json['unit'] ?? '').toString(),
      status: (json['status'] ?? 'NORMAL').toString(),
      colorHex: (json['colorHex'] ?? '#15803D').toString(),
    );
  }
}

class DynamicEntityItem {
  final String title;
  final String subtitle;
  final String status;
  final String colorHex;
  final Map<String, String> details;
  final String? targetType; // 'native' | 'dynamic_module' | 'web'
  final String? target;

  const DynamicEntityItem({
    required this.title,
    this.subtitle = '',
    this.status = '',
    this.colorHex = '#2563EB',
    this.details = const {},
    this.targetType,
    this.target,
  });

  factory DynamicEntityItem.fromJson(Map<String, dynamic> json) {
    final detailsMap = <String, String>{};
    if (json['details'] is Map) {
      (json['details'] as Map).forEach((k, v) {
        detailsMap[k.toString()] = (v ?? '').toString();
      });
    }
    return DynamicEntityItem(
      title: (json['title'] ?? '').toString(),
      subtitle: (json['subtitle'] ?? '').toString(),
      status: (json['status'] ?? '').toString(),
      colorHex: (json['colorHex'] ?? '#2563EB').toString(),
      details: detailsMap,
      targetType: json['targetType']?.toString(),
      target: json['target']?.toString(),
    );
  }
}

class DynamicChartSeries {
  final String name;
  final String colorHex;
  final List<double> values;

  const DynamicChartSeries({
    required this.name,
    this.colorHex = '#2563EB',
    this.values = const [],
  });

  factory DynamicChartSeries.fromJson(Map<String, dynamic> json) {
    final raw = json['values'] is List ? json['values'] as List : const [];
    return DynamicChartSeries(
      name: (json['name'] ?? 'Series').toString(),
      colorHex: (json['colorHex'] ?? '#2563EB').toString(),
      values: raw
          .map((e) => double.tryParse(e.toString()) ?? 0.0)
          .toList(),
    );
  }
}
