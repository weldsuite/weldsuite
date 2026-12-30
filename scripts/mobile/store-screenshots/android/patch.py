#!/usr/bin/env python3
"""Points a checkout's debug build of one Android app at the demo server on
localhost over plain http. Never commit the result.

    python3 patch.py weldcrm
"""
import sys
from pathlib import Path

app = sys.argv[1]
root = Path(__file__).resolve().parents[4] / "apps/android"


def edit(path, *changes):
    text = path.read_text()
    for old, new in changes:
        if text.count(old) != 1:
            sys.exit(f"{path}: expected once: {old}")
        text = text.replace(old, new)
    path.write_text(text)


edit(root / f"apps/{app}/build.gradle.kts",
     ("https://app.test.weldsuite.eu", "http://localhost:8787"),
     ('applicationIdSuffix = ".dev"', ""))
debug = root / f"apps/{app}/src/debug/AndroidManifest.xml"
debug.parent.mkdir(parents=True, exist_ok=True)
debug.write_text('<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n'
                 '    <application android:usesCleartextTraffic="true" />\n</manifest>\n')
edit(root / "core/src/main/kotlin/org/weldsuite/core/auth/OidcSession.kt",
     ("AuthorizationService(appContext) }",
      "AuthorizationService(appContext, net.openid.appauth.AppAuthConfiguration.Builder()"
      ".setConnectionBuilder(demoConnection).setSkipIssuerHttpsCheck(true).build()) }"),
     ("AuthorizationServiceConfiguration.fetchFromIssuer(settings.issuer.toUri()) { config, exception ->",
      "val done = AuthorizationServiceConfiguration.RetrieveConfigurationCallback { config, exception ->"),
     ("        configuration = fetched\n", "        configuration = fetched\n"),
     ("""kotlin.Result.failure(exception ?: AuthorizationException.GeneralErrors.NETWORK_ERROR),
                    )
                }
            }
""", """kotlin.Result.failure(exception ?: AuthorizationException.GeneralErrors.NETWORK_ERROR),
                    )
                }
            }
            AuthorizationServiceConfiguration.fetchFromIssuer(settings.issuer.toUri(), done, demoConnection)
"""),
     ("class OidcSession internal constructor(",
      "private val demoConnection = net.openid.appauth.connectivity.ConnectionBuilder { "
      "java.net.URL(it.toString()).openConnection() as java.net.HttpURLConnection }\n\n"
      "class OidcSession internal constructor("))
if app == "weldpass":
    # A password manager blocks screenshots.
    edit(root / "apps/weldpass/src/main/kotlin/com/weldsuite/weldpass/MainActivity.kt",
         ("setFlags(WindowManager.LayoutParams.FLAG_SECURE,", "setFlags(0,"))
