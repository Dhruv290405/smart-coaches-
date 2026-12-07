import 'dart:io' show Platform;

import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:in_app_update/in_app_update.dart';
import 'package:smart_coach_new/core/utils/logger.dart';

/// Checks Google Play for a newer app release and shows Play's native update UI.
/// Safely no-ops on Web, iOS, or sideloaded/debug APKs not installed via Play Store.
class AppUpdateService {
  AppUpdateService._();

  static final Logger _log = Logger('AppUpdateService');
  static bool _checkedThisSession = false;

  static Future<void> checkAndPrompt(BuildContext context) async {
    if (_checkedThisSession || kIsWeb || !Platform.isAndroid) return;
    _checkedThisSession = true;

    try {
      final info = await InAppUpdate.checkForUpdate();
      if (info.updateAvailability != UpdateAvailability.updateAvailable) {
        return;
      }

      if (info.immediateUpdateAllowed && info.updatePriority >= 4) {
        await InAppUpdate.performImmediateUpdate();
        return;
      }

      if (info.flexibleUpdateAllowed) {
        final result = await InAppUpdate.startFlexibleUpdate();
        if (result == AppUpdateResult.success && context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: const Text('Smart Coach update ready to install.'),
              duration: const Duration(seconds: 8),
              action: SnackBarAction(
                label: 'RESTART',
                onPressed: () {
                  InAppUpdate.completeFlexibleUpdate().catchError((e) {
                    _log.warn('completeFlexibleUpdate failed: $e');
                  });
                },
              ),
            ),
          );
        }
        return;
      }

      if (info.immediateUpdateAllowed) {
        await InAppUpdate.performImmediateUpdate();
      }
    } catch (e) {
      // Expected when installed outside Google Play (e.g., local debug/sideloaded APK).
      _log.info('Play in-app update check skipped: $e');
    }
  }
}
