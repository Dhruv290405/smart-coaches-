import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:get_it/get_it.dart';
import 'package:smart_coach_new/core/utils/color_constants.dart';
import 'package:smart_coach_new/core/utils/prefs.dart';
import 'package:webview_flutter/webview_flutter.dart';

/// Embedded authenticated WebView module for server-hosted custom screens.
class WebModuleScreen extends StatefulWidget {
  final String title;
  final String url;

  const WebModuleScreen({
    super.key,
    required this.title,
    required this.url,
  });

  @override
  State<WebModuleScreen> createState() => _WebModuleScreenState();
}

class _WebModuleScreenState extends State<WebModuleScreen> {
  static const List<String> _allowedHosts = [
    'api.vaspsystemic.com',
    'www.vaspsystemic.com',
    'vaspsystemic.com',
  ];

  WebViewController? _controller;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _initController();
  }

  bool _isAllowedUrl(Uri? uri) {
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) return false;
    final host = uri.host.toLowerCase();
    return _allowedHosts.any((h) => host == h || host.endsWith('.$h'));
  }

  void _initController() {
    final uri = Uri.tryParse(widget.url.trim());
    if (!_isAllowedUrl(uri)) {
      _error = 'Blocked untrusted or non-HTTPS module URL.';
      _loading = false;
      return;
    }

    if (kIsWeb) {
      _loading = false;
      return;
    }

    final token = GetIt.I<Prefs>().token;
    final headers = <String, String>{
      'X-App-Platform': 'android',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };

    final controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(Colors.white)
      ..setNavigationDelegate(
        NavigationDelegate(
          onPageStarted: (_) {
            if (mounted) setState(() => _loading = true);
          },
          onPageFinished: (_) {
            if (mounted) setState(() => _loading = false);
          },
          onWebResourceError: (err) {
            if (mounted && err.isForMainFrame == true) {
              setState(() {
                _loading = false;
                _error = err.description;
              });
            }
          },
          onNavigationRequest: (request) {
            final target = Uri.tryParse(request.url);
            if (_isAllowedUrl(target)) {
              return NavigationDecision.navigate;
            }
            return NavigationDecision.prevent;
          },
        ),
      )
      ..loadRequest(uri!, headers: headers);

    _controller = controller;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: ColorConstants.screenBgColor,
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0.5,
        iconTheme: const IconThemeData(color: Colors.black),
        title: Text(
          widget.title,
          style: const TextStyle(
            color: Colors.black,
            fontWeight: FontWeight.w600,
            fontSize: 16,
          ),
        ),
        actions: [
          if (_controller != null)
            IconButton(
              icon: const Icon(Icons.refresh),
              onPressed: () {
                setState(() {
                  _error = null;
                  _loading = true;
                });
                _controller?.reload();
              },
            ),
        ],
      ),
      body: _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(Icons.error_outline, color: Colors.red, size: 42),
                    const SizedBox(height: 12),
                    Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.black87),
                    ),
                    const SizedBox(height: 16),
                    ElevatedButton(
                      onPressed: () {
                        setState(() {
                          _error = null;
                          _loading = true;
                        });
                        _initController();
                      },
                      child: const Text('Retry'),
                    ),
                  ],
                ),
              ),
            )
          : kIsWeb
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      'Open this web module in your browser:\n${widget.url}',
                      textAlign: TextAlign.center,
                    ),
                  ),
                )
              : Stack(
                  children: [
                    if (_controller != null) WebViewWidget(controller: _controller!),
                    if (_loading)
                      const LinearProgressIndicator(minHeight: 3),
                  ],
                ),
    );
  }
}
