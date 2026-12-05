import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:smart_coach_new/core/config/remote_app_config.dart';
import 'package:smart_coach_new/core/config/sdui_schema.dart';
import 'package:smart_coach_new/core/network/api_constants.dart';
import 'package:smart_coach_new/core/utils/logger.dart';

/// Manages live server-driven UI schemas with local offline caching.
class SduiService {
  SduiService._();
  static final SduiService instance = SduiService._();

  static const String _cacheKey = 'sdui_ui_config_v1';
  final Logger _log = Logger('SduiService');

  final ValueNotifier<SduiConfig> config = ValueNotifier<SduiConfig>(SduiConfig.defaults());
  bool _refreshInFlight = false;

  Future<void> loadCached() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString(_cacheKey);
      if (raw == null || raw.isEmpty) return;
      final decoded = jsonDecode(raw);
      if (decoded is Map<String, dynamic>) {
        config.value = SduiConfig.fromJson(decoded);
      }
    } catch (e) {
      _log.warn('Failed to parse cached SDUI config: $e');
    }
  }

  Future<void> refresh({String? authToken}) async {
    if (_refreshInFlight) return;
    _refreshInFlight = true;
    try {
      final base = ApiConstants.normalizeBaseUrl(ApiConstants.activeBaseUrl);
      final uri = Uri.parse('$base/ui-config');
      final headers = <String, String>{'Accept': 'application/json'};
      if (authToken != null && authToken.isNotEmpty) {
        headers['Authorization'] = 'Bearer $authToken';
      }

      final response = await http
          .get(uri, headers: headers)
          .timeout(const Duration(seconds: 6));

      if (response.statusCode < 200 || response.statusCode >= 300) {
        return;
      }

      final decoded = jsonDecode(response.body);
      if (decoded is! Map<String, dynamic>) return;

      final parsed = SduiConfig.fromJson(decoded);
      config.value = parsed;

      // Sync divisionModules into RemoteAppConfig if backend provided updated mappings.
      if (decoded['divisionModules'] is Map) {
        final mergedRemote = RemoteAppConfig.fromJson({
          'divisionModules': decoded['divisionModules'],
          'rolePermissions': RemoteAppConfig.current.rolePermissions.map(
            (k, v) => MapEntry(k.toString(), v.toList()),
          ),
          'deviceMappings': RemoteAppConfig.current.deviceMappings,
        });
        RemoteAppConfig.current = mergedRemote;
      }

      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_cacheKey, parsed.encode());
    } catch (e) {
      _log.warn('SDUI refresh skipped (using cached/default schema): $e');
    } finally {
      _refreshInFlight = false;
    }
  }
}
