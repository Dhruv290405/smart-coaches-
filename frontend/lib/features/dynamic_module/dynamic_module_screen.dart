import 'dart:convert';
import 'dart:io';

import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:get_it/get_it.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:open_file/open_file.dart';
import 'package:path_provider/path_provider.dart';
import 'package:smart_coach_new/core/config/sdui_icon_registry.dart';
import 'package:smart_coach_new/core/network/api_constants.dart';
import 'package:smart_coach_new/core/utils/color_constants.dart';
import 'package:smart_coach_new/core/utils/prefs.dart';
import 'package:smart_coach_new/features/dynamic_module/dynamic_module_models.dart';
import 'package:smart_coach_new/routes/app_router.dart';

/// Generic backend-driven native module renderer.
/// Supports KPI grids, sensor gauges, coach/device cards, line charts, and exports.
class DynamicModuleScreen extends StatefulWidget {
  final String moduleKey;
  final String? initialTitle;

  const DynamicModuleScreen({
    super.key,
    required this.moduleKey,
    this.initialTitle,
  });

  @override
  State<DynamicModuleScreen> createState() => _DynamicModuleScreenState();
}

class _DynamicModuleScreenState extends State<DynamicModuleScreen> {
  DynamicModuleResponse? _data;
  bool _loading = true;
  String? _error;
  String? _activeFilterKey;
  String? _activeFilterValue;
  bool _exporting = false;

  @override
  void initState() {
    super.initState();
    _fetchModule();
  }

  Future<void> _fetchModule() async {
    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final base = ApiConstants.normalizeBaseUrl(ApiConstants.activeBaseUrl);
      final query = <String, String>{};
      if (_activeFilterKey != null && _activeFilterValue != null) {
        query[_activeFilterKey!] = _activeFilterValue!;
      }

      final uri = Uri.parse('$base/modules/${Uri.encodeComponent(widget.moduleKey)}')
          .replace(queryParameters: query.isEmpty ? null : query);

      final token = GetIt.I<Prefs>().token;
      final response = await http
          .get(
            uri,
            headers: {
              'Accept': 'application/json',
              if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
            },
          )
          .timeout(const Duration(seconds: 20));

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('HTTP ${response.statusCode}');
      }

      final decoded = jsonDecode(response.body);
      if (decoded is! Map<String, dynamic>) {
        throw Exception('Invalid module payload');
      }

      if (!mounted) return;
      setState(() {
        _data = DynamicModuleResponse.fromJson(decoded, widget.moduleKey);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'Failed to load module: $e';
        _loading = false;
      });
    }
  }

  Future<void> _downloadExport(String url) async {
    if (kIsWeb) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Report URL: $url')),
      );
      return;
    }

    setState(() => _exporting = true);
    try {
      final token = GetIt.I<Prefs>().token;
      final resolvedUrl = url.startsWith('http')
          ? url
          : '${ApiConstants.normalizeBaseUrl(ApiConstants.activeBaseUrl)}$url';
      final response = await http
          .get(
            Uri.parse(resolvedUrl),
            headers: {
              if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
            },
          )
          .timeout(const Duration(seconds: 30));

      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('Export failed (HTTP ${response.statusCode})');
      }

      final contentType = response.headers['content-type'] ?? '';
      final ext = contentType.contains('csv') ? 'csv' : 'pdf';
      final dir = await getTemporaryDirectory();
      final file = File(
        '${dir.path}/${widget.moduleKey}_${DateTime.now().millisecondsSinceEpoch}.$ext',
      );
      await file.writeAsBytes(response.bodyBytes);
      await OpenFile.open(file.path);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Export error: $e'), backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  void _handleTargetTap(String? targetType, String? target, String title) {
    if (target == null || target.isEmpty) return;
    switch (targetType) {
      case 'native':
        context.push(target);
        break;
      case 'web':
        context.push(
          AppRouter.webModuleRoute,
          extra: {'title': title, 'url': target},
        );
        break;
      case 'dynamic_module':
      default:
        context.push(
          '${AppRouter.dynamicModuleBaseRoute}/${Uri.encodeComponent(target)}',
          extra: {'title': title},
        );
        break;
    }
  }

  @override
  Widget build(BuildContext context) {
    final title = _data?.title ?? widget.initialTitle ?? widget.moduleKey;

    return Scaffold(
      backgroundColor: ColorConstants.screenBgColor,
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0.5,
        iconTheme: const IconThemeData(color: Colors.black),
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              title,
              style: const TextStyle(
                color: Colors.black,
                fontWeight: FontWeight.w600,
                fontSize: 16,
              ),
            ),
            if ((_data?.subtitle ?? '').isNotEmpty)
              Text(
                _data!.subtitle,
                style: TextStyle(color: Colors.grey.shade600, fontSize: 11),
              ),
          ],
        ),
        actions: [
          if ((_data?.exportUrl ?? '').isNotEmpty)
            IconButton(
              icon: _exporting
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.download_outlined),
              tooltip: 'Export Report',
              onPressed: _exporting ? null : () => _downloadExport(_data!.exportUrl!),
            ),
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: _fetchModule,
          ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.cloud_off, size: 42, color: Colors.red),
                        const SizedBox(height: 12),
                        Text(_error!, textAlign: TextAlign.center),
                        const SizedBox(height: 16),
                        ElevatedButton(
                          onPressed: _fetchModule,
                          child: const Text('Retry'),
                        ),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _fetchModule,
                  child: ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      if ((_data?.filters ?? []).isNotEmpty) _buildFilterRow(),
                      ...(_data?.blocks ?? []).map(_buildBlock),
                      if ((_data?.blocks ?? []).isEmpty)
                        const Padding(
                          padding: EdgeInsets.symmetric(vertical: 48),
                          child: Center(child: Text('No module data available.')),
                        ),
                    ],
                  ),
                ),
    );
  }

  Widget _buildFilterRow() {
    final filters = _data!.filters;
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: filters.map((f) {
            final selected = _activeFilterKey == f.key &&
                _activeFilterValue == (f.value ?? f.label);
            return Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                label: Text(f.label),
                selected: selected,
                onSelected: (_) {
                  setState(() {
                    if (selected) {
                      _activeFilterKey = null;
                      _activeFilterValue = null;
                    } else {
                      _activeFilterKey = f.key;
                      _activeFilterValue = f.value ?? f.label;
                    }
                  });
                  _fetchModule();
                },
              ),
            );
          }).toList(),
        ),
      ),
    );
  }

  Widget _buildBlock(DynamicBlock block) {
    switch (block.type) {
      case 'summary_grid':
        return _buildSummaryGrid(block);
      case 'gauge_grid':
        return _buildGaugeGrid(block);
      case 'entity_list':
        return _buildEntityList(block);
      case 'line_chart':
        return _buildLineChart(block);
      case 'info_banner':
      default:
        return _buildInfoBanner(block);
    }
  }

  Widget _buildSectionTitle(String title) {
    if (title.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Text(
        title,
        style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
      ),
    );
  }

  Widget _buildInfoBanner(DynamicBlock block) {
    final color = SduiIconRegistry.colorFromHex(block.colorHex);
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border(left: BorderSide(color: color, width: 4)),
        boxShadow: [
          BoxShadow(color: Colors.black.withValues(alpha: 0.04), blurRadius: 8),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(SduiIconRegistry.iconFor(block.icon), color: color, size: 22),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (block.title.isNotEmpty)
                  Text(
                    block.title,
                    style: TextStyle(fontWeight: FontWeight.w700, color: color, fontSize: 14),
                  ),
                if (block.body.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(block.body, style: TextStyle(color: Colors.grey.shade700, fontSize: 13)),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSummaryGrid(DynamicBlock block) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _buildSectionTitle(block.title),
        GridView.builder(
          itemCount: block.items.length,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 2,
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            childAspectRatio: 1.65,
          ),
          itemBuilder: (context, index) {
            final item = block.items[index];
            final color = SduiIconRegistry.colorFromHex(item.colorHex);
            return Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                boxShadow: [
                  BoxShadow(color: Colors.black.withValues(alpha: 0.04), blurRadius: 8),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text(
                          item.title,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w500),
                        ),
                      ),
                      CircleAvatar(
                        radius: 14,
                        backgroundColor: color.withValues(alpha: 0.13),
                        child: Icon(SduiIconRegistry.iconFor(item.icon), color: color, size: 15),
                      ),
                    ],
                  ),
                  Text(
                    item.value,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(fontSize: 19, fontWeight: FontWeight.w700, color: color),
                  ),
                ],
              ),
            );
          },
        ),
        const SizedBox(height: 16),
      ],
    );
  }

  Widget _buildGaugeGrid(DynamicBlock block) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _buildSectionTitle(block.title),
        GridView.builder(
          itemCount: block.gauges.length,
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 2,
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            childAspectRatio: 1.05,
          ),
          itemBuilder: (context, index) {
            final g = block.gauges[index];
            final color = SduiIconRegistry.colorFromHex(g.colorHex);
            final span = (g.max - g.min).abs() < 0.001 ? 100.0 : (g.max - g.min);
            final progress = ((g.value - g.min) / span).clamp(0.0, 1.0);

            return Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: color.withValues(alpha: 0.06),
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: color.withValues(alpha: 0.2)),
              ),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(g.label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13)),
                  SizedBox(
                    width: 68,
                    height: 68,
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        CircularProgressIndicator(
                          value: progress,
                          strokeWidth: 7,
                          backgroundColor: color.withValues(alpha: 0.16),
                          valueColor: AlwaysStoppedAnimation<Color>(color),
                        ),
                        Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              g.value.toStringAsFixed(g.value % 1 == 0 ? 0 : 2),
                              style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14, color: color),
                            ),
                            if (g.unit.isNotEmpty)
                              Text(g.unit, style: TextStyle(fontSize: 10, color: Colors.grey.shade700)),
                          ],
                        ),
                      ],
                    ),
                  ),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      g.status,
                      style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 10.5),
                    ),
                  ),
                ],
              ),
            );
          },
        ),
        const SizedBox(height: 16),
      ],
    );
  }

  Widget _buildEntityList(DynamicBlock block) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _buildSectionTitle(block.title),
        ...block.entities.map((e) {
          final color = SduiIconRegistry.colorFromHex(e.colorHex);
          return GestureDetector(
            onTap: (e.target != null && e.target!.isNotEmpty)
                ? () => _handleTargetTap(e.targetType, e.target, e.title)
                : null,
            child: Container(
              margin: const EdgeInsets.only(bottom: 10),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.grey.shade200),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(e.title, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
                            if (e.subtitle.isNotEmpty)
                              Text(e.subtitle, style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
                          ],
                        ),
                      ),
                      if (e.status.isNotEmpty)
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                          decoration: BoxDecoration(
                            color: color.withValues(alpha: 0.12),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: Text(
                            e.status,
                            style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 11),
                          ),
                        ),
                    ],
                  ),
                  if (e.details.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    ...e.details.entries.map(
                      (kv) => Padding(
                        padding: const EdgeInsets.only(bottom: 4),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Text(kv.key, style: TextStyle(color: Colors.grey.shade600, fontSize: 12)),
                            Text(kv.value, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 12)),
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 12),
      ],
    );
  }

  Widget _buildLineChart(DynamicBlock block) {
    if (block.series.isEmpty) return const SizedBox.shrink();

    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.grey.shade200),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          _buildSectionTitle(block.title),
          Wrap(
            spacing: 12,
            runSpacing: 6,
            children: block.series.map((s) {
              final c = SduiIconRegistry.colorFromHex(s.colorHex);
              return Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(width: 10, height: 10, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
                  const SizedBox(width: 5),
                  Text(s.name, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w500)),
                ],
              );
            }).toList(),
          ),
          const SizedBox(height: 14),
          SizedBox(
            height: 210,
            child: LineChart(
              LineChartData(
                gridData: const FlGridData(show: true),
                borderData: FlBorderData(show: false),
                titlesData: FlTitlesData(
                  topTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  rightTitles: const AxisTitles(sideTitles: SideTitles(showTitles: false)),
                  bottomTitles: AxisTitles(
                    sideTitles: SideTitles(
                      showTitles: block.xLabels.isNotEmpty,
                      reservedSize: 24,
                      getTitlesWidget: (val, _) {
                        final idx = val.toInt();
                        if (idx < 0 || idx >= block.xLabels.length) {
                          return const SizedBox.shrink();
                        }
                        return Text(block.xLabels[idx], style: const TextStyle(fontSize: 10));
                      },
                    ),
                  ),
                ),
                lineBarsData: block.series.map((s) {
                  final c = SduiIconRegistry.colorFromHex(s.colorHex);
                  return LineChartBarData(
                    color: c,
                    barWidth: 2.5,
                    isCurved: true,
                    dotData: const FlDotData(show: false),
                    spots: List.generate(
                      s.values.length,
                      (i) => FlSpot(i.toDouble(), s.values[i]),
                    ),
                  );
                }).toList(),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
