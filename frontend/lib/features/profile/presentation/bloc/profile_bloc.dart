import 'dart:convert';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:injectable/injectable.dart';
import 'package:smart_coach_new/core/permissions/bloc/permission_bloc.dart';
import 'package:smart_coach_new/core/permissions/bloc/permission_event.dart';
import 'package:smart_coach_new/core/utils/prefs.dart';
import 'package:smart_coach_new/features/profile/domain/usecases/profile_usecase.dart';
import 'package:smart_coach_new/services/fcm_service.dart';
import 'package:http/http.dart' as http;
import 'package:smart_coach_new/core/network/api_constants.dart';
import 'package:smart_coach_new/features/profile/presentation/bloc/profile_event.dart';
import 'package:smart_coach_new/features/profile/presentation/bloc/profile_state.dart';

@injectable
class ProfileBloc extends Bloc<ProfileEvent, ProfileState> {
  final ProfileUseCase profileUseCase;
  final Prefs prefs;
  final PermissionBloc permissionBloc;

  ProfileBloc({
    required this.profileUseCase,
    required this.prefs,
    required this.permissionBloc,
  }) : super(ProfileInitial()) {
    on<FetchProfile>(_onFetchProfile);
    on<LogoutRequested>(_onLogoutRequested);
    on<DeleteAccountRequested>(_onDeleteAccountRequested);
  }

  void _onFetchProfile(FetchProfile event, Emitter<ProfileState> emit) async {
    emit(ProfileLoading());
    try {
      final (profile, message) = await profileUseCase();

      // Update permissions based on profile role
      permissionBloc.add(UpdatePermissions(
        roleId: profile.roleId,
        roleName: null, // You can add roleName from profile if available
      ));

      emit(ProfileLoaded(profile, message));
    } catch (e) {
      emit(ProfileFailure(message: e.toString()));
    }
  }

  void _onLogoutRequested(
      LogoutRequested event, Emitter<ProfileState> emit) async {
    try {
      final token = prefs.token;
      final fcmToken = await FCMService.getToken();
      if (token != null && fcmToken != null) {
        await http.delete(
          Uri.parse('${ApiConstants.activeBaseUrl}/fcm/fcm-token'),
          headers: {
            'Authorization': 'Bearer $token',
            'Content-Type': 'application/json',
          },
          body: '{"fcm_token":"$fcmToken"}',
        );
      }
      await prefs.clear();

      // Clear permissions on logout
      permissionBloc.add(const ClearPermissions());

      emit(ProfileLogoutSuccess());
    } catch (e) {
      emit(ProfileFailure(message: e.toString()));
    }
  }

  Future<void> _onDeleteAccountRequested(
      DeleteAccountRequested event, Emitter<ProfileState> emit) async {
    emit(ProfileLoading());
    try {
      final token = prefs.token;
      if (token == null || token.isEmpty) {
        emit(ProfileFailure(message: 'Session expired. Please log in again.'));
        return;
      }

      final response = await http
          .delete(
            Uri.parse('${ApiConstants.activeBaseUrl}/auth/account'),
            headers: {
              'Authorization': 'Bearer $token',
              'Content-Type': 'application/json',
            },
          )
          .timeout(const Duration(seconds: 20));

      if (response.statusCode < 200 || response.statusCode >= 300) {
        String msg = 'Unable to delete account (HTTP ${response.statusCode})';
        try {
          final decoded = jsonDecode(response.body);
          if (decoded is Map && decoded['message'] != null) {
            msg = decoded['message'].toString();
          }
        } catch (_) {}
        emit(ProfileFailure(message: msg));
        return;
      }

      await prefs.clear();
      permissionBloc.add(const ClearPermissions());
      emit(ProfileAccountDeleted());
    } catch (e) {
      emit(ProfileFailure(message: e.toString()));
    }
  }
}
