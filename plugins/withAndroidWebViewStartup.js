const { withAppBuildGradle, withMainActivity } = require('expo/config-plugins');

const dependency = 'implementation("androidx.webkit:webkit:1.16.0")';
const startup = `
    if (!webViewStartupRequested) {
      webViewStartupRequested = true
      val executor = Executors.newSingleThreadExecutor()
      WebViewCompat.startUpWebView(
        applicationContext,
        WebViewStartUpConfig.Builder(executor).build(),
        object : WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException> {
          override fun onResult(result: WebViewStartUpResult) { executor.shutdown() }
          override fun onError(error: WebViewStartupException) { executor.shutdown() }
        },
      )
    }
`;

module.exports = function withAndroidWebViewStartup(config) {
  config = withAppBuildGradle(config, (mod) => {
    const { contents } = mod.modResults;
    if (contents.includes(dependency)) return mod;
    const dependencies = /^dependencies \{/m;
    if (!dependencies.test(contents)) throw new Error('Cannot configure Android WebView startup dependency.');
    mod.modResults.contents = contents.replace(dependencies, `$&\n    ${dependency}`);
    return mod;
  });

  return withMainActivity(config, (mod) => {
    const { contents } = mod.modResults;
    if (contents.includes('WebViewCompat.startUpWebView(')) return mod;
    const activity = 'class MainActivity : ReactActivity() {';
    const onCreate = '    super.onCreate(null)';
    if (mod.modResults.language !== 'kt' || !contents.includes(activity) || !contents.includes(onCreate)) {
      throw new Error('Cannot configure Android WebView startup in MainActivity.');
    }
    // The wallet SDK constructs its WebView during React startup. Begin WebKit work before React starts.
    mod.modResults.contents = contents
      .replace(/^package .+$/m, `$&\n\nimport androidx.webkit.WebViewCompat\nimport androidx.webkit.WebViewOutcomeReceiver\nimport androidx.webkit.WebViewStartUpConfig\nimport androidx.webkit.WebViewStartUpResult\nimport androidx.webkit.WebViewStartupException\nimport java.util.concurrent.Executors`)
      .replace(activity, `${activity}\n  private companion object {\n    var webViewStartupRequested = false\n  }\n`)
      .replace(onCreate, `${startup}${onCreate}`);
    return mod;
  });
};
