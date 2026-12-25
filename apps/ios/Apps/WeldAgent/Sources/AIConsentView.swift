import SwiftUI
import WeldCore
import WeldUI

/// Asks each person once, before anything goes to an AI model, to agree to
/// what is sent and to whom (App Store guideline 5.1.2(i)). The providers are
/// the ones a workspace admin can choose from: name a new one here too.
struct AIConsentGate<Content: View>: View {
    let env: AppEnvironment
    @ViewBuilder let content: () -> Content
    @AppStorage private var agreed: Bool

    init(env: AppEnvironment, person: Person, @ViewBuilder content: @escaping () -> Content) {
        self.env = env
        self.content = content
        _agreed = AppStorage(wrappedValue: false, "weldagent.aiConsent.\(person.id)")
    }

    var body: some View {
        if agreed {
            content()
        } else {
            VStack(spacing: Tokens.Spacing.m) {
                Text(AgentStrings.aiConsentTitle)
                    .font(.inter(.title2, weight: .bold))
                Text(AgentStrings.aiConsentMessage)
                    .foregroundStyle(.secondary)
                Button(AgentStrings.aiConsentAgree) { agreed = true }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .padding(.top, Tokens.Spacing.s)
                    .accessibilityIdentifier("ai-consent-agree")
                Button(CoreStrings.commonSignOut) { Task { await env.signOut() } }
            }
            .multilineTextAlignment(.center)
            .padding(Tokens.Spacing.xl)
            .frame(maxWidth: 420)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}
