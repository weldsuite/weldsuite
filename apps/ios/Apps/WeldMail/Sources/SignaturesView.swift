import SwiftUI
import WeldCore
import WeldUI

/// The signatures the person can put under their mail, read only: they are
/// made and edited in WeldSuite on the web, which the button opens.
struct SignaturesView: View {
    let env: AppEnvironment
    let store: MailStore

    @Environment(\.openURL) private var openURL
    @State private var items: [MailSignature] = []
    @State private var loading = true
    @State private var error: APIError?
    @State private var reload = 0

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: Tokens.Spacing.m) {
                    Text(MailStrings.signaturesAbout)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                    if let url = URL(string: Signatures.manageURL(serverOrigin: env.serverURL.absoluteString)) {
                        Button {
                            openURL(url)
                        } label: {
                            Label(MailStrings.signaturesManageOnWeb, systemImage: "arrow.up.right.square")
                        }
                        .buttonStyle(.soft)
                        .accessibilityIdentifier("signatures-manage")
                    }
                }
                .padding(.vertical, Tokens.Spacing.s)
            }
            .listRowSeparator(.hidden)

            if loading {
                ProgressView().frame(maxWidth: .infinity).padding(48).listRowSeparator(.hidden)
            } else if let error, items.isEmpty {
                LoadErrorView(error: error) { reload += 1 }.listRowSeparator(.hidden)
            } else if items.isEmpty {
                MailEmptyView(title: MailStrings.signaturesEmpty, description: MailStrings.signaturesEmptyHint, systemImage: "signature")
                    .frame(maxWidth: .infinity)
                    .listRowSeparator(.hidden)
            } else {
                ForEach(items) { signature in
                    SignatureRow(signature: signature)
                }
            }
        }
        .pageSurface()
        .listStyle(.plain)
        .accessibilityIdentifier("signatures-list")
        .refreshable { await load() }
        .navigationTitle(MailStrings.signaturesTitle)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: reload) { await load() }
    }

    /// Read again each time: they may have just been changed on the web.
    private func load() async {
        error = nil
        do {
            items = Signatures.sorted(try await store.signaturesCached(reload: true))
        } catch {
            self.error = APIError.from(error)
        }
        loading = false
    }
}

private struct SignatureRow: View {
    let signature: MailSignature

    var body: some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.xs) {
            HStack(spacing: Tokens.Spacing.s) {
                Text(signature.name).fontWeight(.semibold).lineLimit(1)
                if signature.isDefault {
                    StatusBadge(MailStrings.signaturesDefault, color: Tokens.Status.info)
                }
            }
            if !signature.text.isEmpty {
                Text(signature.text)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(2)
            }
        }
        .padding(.vertical, Tokens.Spacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("signature-row")
    }
}
