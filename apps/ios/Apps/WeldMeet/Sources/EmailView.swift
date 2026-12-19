import QuickLook
import SwiftUI
import WeldCore
import WeldUI

/// An email from a contact's E-mails tab, as WeldMail's message screen
/// shows it: the subject, the sender with who it went to and when, the body
/// (WeldMail's sanitized web view) and its files. Reply, Reply all and
/// Forward float at the bottom as WeldMail's glass buttons, and hand the
/// answer to WeldMail, which threads it and quotes the message.
struct EmailView: View {
    let store: MeetStore
    let id: String
    /// The member's own address: "me" in the header, and never answered to.
    let me: String?

    @Environment(Toaster.self) private var toaster
    @Environment(\.openURL) private var openURL
    @State private var message: EmailMessage?
    @State private var error: APIError?
    @State private var opening: String?
    @State private var preview: URL?

    var body: some View {
        Group {
            if let message {
                content(message)
            } else if let error {
                LoadErrorView(error: error) { await load() }
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Tokens.Palette.background)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        // The answer bar along the bottom, as in WeldMail: no tab bar under it.
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    if let link = URL(string: "weldmail://message/\(id)") { openURL(link) }
                } label: {
                    Image("lucide-mail").renderingMode(.template)
                }
                .accessibilityLabel(MeetStrings.emailOpenInMail)
                .accessibilityIdentifier("email-open-in-mail")
            }
        }
        .quickLookPreview($preview)
        .task { await load() }
    }

    private func load() async {
        error = nil
        do {
            message = try await store.email(id)
        } catch {
            self.error = APIError.from(error)
        }
    }

    // MARK: Content

    private func content(_ message: EmailMessage) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(message.subject ?? MeetStrings.peopleNoSubject)
                    .font(.inter(.headline))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, Tokens.Spacing.l)
                    .padding(.top, Tokens.Spacing.xs)
                    .padding(.bottom, Tokens.Spacing.m)
                    .accessibilityIdentifier("email-subject")
                EmailHairline()
                EmailHeader(message: message, me: me)
                Group {
                    if let html = message.htmlBody {
                        EmailWebView(html: html, fontSize: 14, lineHeight: 1.625, initialHeight: 300)
                    } else {
                        let text = message.textBody ?? message.preview ?? ""
                        Text(text.isEmpty ? MeetStrings.emailNoContent : text)
                            .font(.inter(.subheadline))
                            .lineSpacing(4)
                            .foregroundStyle(text.isEmpty ? Tokens.Palette.mutedForeground : Tokens.Palette.foreground)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
                .padding(.top, Tokens.Spacing.s)
                .padding(.bottom, Tokens.Spacing.l)
                if !message.attachments.isEmpty {
                    attachments(message.attachments)
                }
                Spacer(minLength: Tokens.Spacing.l)
            }
        }
        .accessibilityIdentifier("email-screen")
        // WeldMail's answer bar: the usual answer as black glass (Reply all
        // when it went to more people), the others as glass circles.
        .emailBottomBar {
            HStack(spacing: Tokens.Spacing.s) {
                if message.to.count + message.cc.count > 1 {
                    mainButton(MeetStrings.emailReplyAll, symbol: "arrowshape.turn.up.left.2") { answer(message, .replyAll) }
                        .accessibilityIdentifier("email-reply-all")
                    circleButton(MeetStrings.emailReply, symbol: "arrowshape.turn.up.left") { answer(message, .reply) }
                        .accessibilityIdentifier("email-reply")
                } else {
                    mainButton(MeetStrings.emailReply, symbol: "arrowshape.turn.up.left") { answer(message, .reply) }
                        .accessibilityIdentifier("email-reply")
                }
                circleButton(MeetStrings.emailForward, symbol: "arrowshape.turn.up.right") { answer(message, .forward) }
                    .accessibilityIdentifier("email-forward")
            }
            .padding(.horizontal, Tokens.Spacing.l)
            .padding(.top, Tokens.Spacing.s)
            .padding(.bottom, Tokens.Spacing.xs)
        }
    }

    /// The email's files as WeldMail's outlined chips; one opens in Quick Look.
    private func attachments(_ files: [EmailAttachment]) -> some View {
        VStack(alignment: .leading, spacing: Tokens.Spacing.s) {
            ForEach(files) { file in
                let name = file.fileName.isEmpty ? MeetStrings.emailAttachment : file.fileName
                Button {
                    open(file, name: name)
                } label: {
                    HStack(spacing: Tokens.Spacing.s) {
                        if opening == file.id {
                            ProgressView().controlSize(.small)
                        } else {
                            LucideIcon("lucide-paperclip").font(.system(size: 14))
                        }
                        Text(name).font(.inter(.subheadline)).lineLimit(1)
                        if file.size > 0 {
                            Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file))
                                .font(.inter(.caption))
                                .foregroundStyle(Tokens.Palette.mutedForeground)
                        }
                    }
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.horizontal, Tokens.Spacing.m)
                    .padding(.vertical, 6)
                    .overlay(RoundedRectangle(cornerRadius: Tokens.Radius.medium).stroke(Tokens.Palette.border))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(opening != nil)
                .accessibilityIdentifier("email-attachment")
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.s)
    }

    // MARK: Actions

    /// Into WeldMail's composer; a phone without WeldMail gets its mail app.
    private func answer(_ message: EmailMessage, _ kind: MailAnswer) {
        guard let links = MeetLogic.mailAnswer(message, kind, me: me) else { return }
        MeetFeel.select()
        openURL(links.app) { accepted in
            if !accepted { openURL(links.fallback) }
        }
    }

    private func open(_ file: EmailAttachment, name: String) {
        opening = file.id
        Task {
            do {
                preview = try await store.attachmentFile(file, name: name)
            } catch {
                let status = APIError.from(error).status
                toaster.show(status == 404 || status == 403
                    ? MeetStrings.emailAttachmentUnavailable(name: name)
                    : MeetStrings.emailDownloadFailed(name: name))
            }
            opening = nil
        }
    }

    // MARK: Buttons

    private func mainButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: Tokens.Spacing.s) {
                Image(systemName: symbol).font(.system(size: 16, weight: .medium))
                Text(title).font(.inter(.callout, weight: .semibold)).lineLimit(1)
            }
            .foregroundStyle(Tokens.Palette.background)
            .frame(maxWidth: .infinity, minHeight: EmailBar.size)
            .contentShape(Capsule())
            .answerGlass(primary: true, in: Capsule())
        }
        .buttonStyle(.plain)
    }

    private func circleButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .medium))
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(width: EmailBar.size, height: EmailBar.size)
                .contentShape(Circle())
                .answerGlass(primary: false, in: Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .help(title)
    }
}

private enum EmailBar {
    static let size: CGFloat = 44
}

/// The sender, who it went to ("aan mij") and when, as WeldMail's header.
private struct EmailHeader: View {
    let message: EmailMessage
    let me: String?

    var body: some View {
        let sender = message.from?.shown ?? MeetStrings.emailNoSender
        let names = MeetLogic.recipientNames(message, me: me, meLabel: MeetStrings.emailMe)
        let toLine = names.isEmpty || names == [MeetStrings.emailMe] ? MeetStrings.emailToMe : MeetStrings.emailTo(recipients: names.joined(separator: ", "))
        HStack(spacing: Tokens.Spacing.m) {
            AvatarView(name: sender, size: 40)
            VStack(alignment: .leading, spacing: 1) {
                Text(sender)
                    .font(.inter(.subheadline, weight: .semibold))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                Text(toLine)
                    .font(.inter(.footnote))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
            Spacer(minLength: 0)
            if let date = message.date {
                Text(date.formatted(.dateTime.day().month(.abbreviated).hour().minute()))
                    .font(.inter(.caption))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.top, Tokens.Spacing.l)
        .accessibilityElement(children: .combine)
    }
}

/// A one-pixel line in the border colour.
private struct EmailHairline: View {
    @Environment(\.displayScale) private var scale

    var body: some View {
        Rectangle().fill(Tokens.Palette.border).frame(height: 1 / max(scale, 1))
    }
}

private extension View {
    /// Liquid Glass on iOS 26 and later, black for the main answer; before
    /// that a black fill or the regular material. As WeldMail's.
    @ViewBuilder
    func answerGlass(primary: Bool, in shape: some Shape) -> some View {
        if #available(iOS 26.0, *) {
            glassEffect(primary ? .regular.tint(Tokens.Palette.foreground).interactive() : .regular.interactive(), in: shape)
        } else {
            background(primary ? AnyShapeStyle(Tokens.Palette.foreground) : AnyShapeStyle(.regularMaterial), in: shape)
        }
    }

    /// A bar along the bottom the email scrolls beneath, with iOS 26's scroll edge effect.
    @ViewBuilder
    func emailBottomBar<Bar: View>(@ViewBuilder _ bar: () -> Bar) -> some View {
        if #available(iOS 26.0, *) {
            safeAreaBar(edge: .bottom, spacing: 0, content: bar)
        } else {
            safeAreaInset(edge: .bottom, spacing: 0, content: bar)
        }
    }
}
