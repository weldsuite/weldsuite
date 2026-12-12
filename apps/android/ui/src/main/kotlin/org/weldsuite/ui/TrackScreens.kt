package org.weldsuite.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.navigation.NavController
import org.weldsuite.core.AppEnvironment
import org.weldsuite.core.panel.screenOfRoute

/**
 * Reports every screen [nav] shows to WeldPanel (`env.panel`), by the route
 * template it was registered with (`invoice/{id}` → `invoice/:id`): never an
 * id, a name or anything else the screen shows. Nothing without a WeldPanel
 * project on the server. Call it once, next to the app's `NavHost`.
 */
@Composable
fun TrackScreens(env: AppEnvironment, nav: NavController) {
    DisposableEffect(env, nav) {
        val listener = NavController.OnDestinationChangedListener { _, destination, _ ->
            screenOfRoute(destination.route)?.let { env.panel?.screen(it) }
        }
        nav.addOnDestinationChangedListener(listener)
        onDispose { nav.removeOnDestinationChangedListener(listener) }
    }
}
