import SwiftUI
import WeldCore

private struct WeldPanelKey: EnvironmentKey {
    static let defaultValue: WeldPanel? = nil
}

extension EnvironmentValues {
    /// The app's WeldPanel client, when the server names a project; `SessionGate` sets it.
    public var weldPanel: WeldPanel? {
        get { self[WeldPanelKey.self] }
        set { self[WeldPanelKey.self] = newValue }
    }
}

extension View {
    /// Reports this screen to WeldPanel each time it appears, under a fixed
    /// name (`home`, `invoices`): never a record's name or id.
    public func panelScreen(_ name: String) -> some View {
        modifier(PanelScreen(name: name))
    }

    /// Reports a navigation destination by its route's case
    /// (`Route.invoice(id)` → `invoice`), never by its values.
    public func panelScreen(route: Any) -> some View {
        modifier(PanelScreen(name: panelScreenName(of: route)))
    }
}

private struct PanelScreen: ViewModifier {
    let name: String
    @Environment(\.weldPanel) private var panel

    func body(content: Content) -> some View {
        content.onAppear { panel?.screen(name) }
    }
}

/// Hands the session to WeldPanel and puts the client in the environment.
struct PanelSession: ViewModifier {
    let env: AppEnvironment

    func body(content: Content) -> some View {
        content
            .environment(\.weldPanel, env.panel)
            .onChange(of: env.state, initial: true) { _, state in env.panel?.sessionChanged(state) }
    }
}
