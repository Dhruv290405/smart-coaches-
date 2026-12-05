import 'package:flutter/material.dart';
import 'package:sizer/sizer.dart';
import 'package:smart_coach_new/core/config/sdui_icon_registry.dart';
import 'package:smart_coach_new/core/config/sdui_schema.dart';
import 'package:smart_coach_new/features/dashboard/domain/entities/dashboard_item.dart';

class CountsDataView extends StatelessWidget {
  final int totalTrains;
  final int smartCoaches;
  final int activeDevices;
  final int activeSensors;
  final int criticalAlerts;
  final int warnings;
  final int moderate;
  final int normalState;
  final int acpDeployed;
  final List<SduiDashboardCard>? remoteCards;
  final Map<String, dynamic> extraCounts;
  final void Function(SduiDashboardCard card)? onCardTap;

  const CountsDataView({
    super.key,
    required this.totalTrains,
    required this.smartCoaches,
    required this.activeDevices,
    required this.activeSensors,
    required this.criticalAlerts,
    required this.warnings,
    required this.moderate,
    required this.normalState,
    this.acpDeployed = 0,
    this.remoteCards,
    this.extraCounts = const {},
    this.onCardTap,
  });

  String _resolveValue(SduiDashboardCard card) {
    if (card.staticValue != null && card.staticValue!.isNotEmpty) {
      return card.staticValue!;
    }
    switch (card.valueKey) {
      case 'totalTrains':
        return totalTrains.toString();
      case 'smartCoaches':
        return smartCoaches.toString();
      case 'activeDevices':
        return activeDevices.toString();
      case 'activeSensors':
        return activeSensors.toString();
      case 'acpDeployed':
        return acpDeployed.toString();
      case 'criticalAlerts':
        return criticalAlerts.toString();
      case 'warnings':
        return warnings.toString();
      case 'moderate':
        return moderate.toString();
      case 'normalState':
        return normalState.toString();
      default:
        return (extraCounts[card.valueKey] ?? 0).toString();
    }
  }

  @override
  Widget build(BuildContext context) {
    final activeCards = (remoteCards != null && remoteCards!.isNotEmpty)
        ? remoteCards!
        : SduiConfig.defaultDashboardCards;

    final List<DashboardItem> items = activeCards
        .map(
          (card) => DashboardItem(
            title: card.title,
            value: _resolveValue(card),
            icon: SduiIconRegistry.iconFor(card.icon),
            color: SduiIconRegistry.colorFromHex(card.colorHex),
            showTextInColor: card.showTextInColor,
          ),
        )
        .toList();

    return GridView.builder(
      itemCount: items.length,
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        crossAxisSpacing: 2.w,
        mainAxisSpacing: 1.h,
        childAspectRatio: 1.7,
      ),
      itemBuilder: (context, index) {
        final item = items[index];
        final cardDef = activeCards[index];
        final hasAction = onCardTap != null &&
            ((cardDef.route != null && cardDef.route!.isNotEmpty) ||
                (cardDef.dynamicModuleKey != null &&
                    cardDef.dynamicModuleKey!.isNotEmpty) ||
                (cardDef.webUrl != null && cardDef.webUrl!.isNotEmpty));

        final cardWidget = Container(
          padding: EdgeInsets.symmetric(horizontal: 3.w, vertical: 2.h),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(3.w),
            boxShadow: [
              BoxShadow(
                color: Colors.grey.shade200,
                blurRadius: 4,
                offset: const Offset(1, 1),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Flexible(
                    child: Text(
                      item.title,
                      maxLines: 2,
                      style: TextStyle(
                        fontSize: 12.sp,
                        color: Colors.black,
                      ),
                    ),
                  ),
                  Container(
                    padding: EdgeInsets.all(1.5.w),
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      color: item.color.withValues(alpha: 0.13),
                    ),
                    child: Icon(item.icon, color: item.color, size: 13.sp),
                  ),
                ],
              ),
              Text(
                item.value,
                maxLines: 1,
                style: TextStyle(
                  fontSize: 16.sp,
                  fontWeight: FontWeight.w700,
                  color: item.showTextInColor ? item.color : Colors.black87,
                ),
              ),
            ],
          ),
        );

        if (!hasAction) return cardWidget;
        return GestureDetector(
          onTap: () => onCardTap!(cardDef),
          child: cardWidget,
        );
      },
    );
  }
}
