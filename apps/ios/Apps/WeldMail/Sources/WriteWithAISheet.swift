import SwiftUI
import WeldCore
import WeldUI

/// "Write with AI", from the composer's sparkle: a reply (or a new email) from
/// a few words in a chosen tone, or a rewrite of what the person wrote. What it
/// writes replaces the body; the composer offers Undo.
struct WriteWithAISheet: View {
    /// Answering a message: the prompt may stay empty and the tones are a reply's.
    let replying: Bool
    /// What the person wrote so far, offered for a rewrite; empty: no rewrites.
    let written: String
    let write: (_ prompt: String, _ tone: MailAITone?) async throws -> MailAIText
    let rewrite: (_ how: MailAIRewrite) async throws -> MailAIText
    let onWritten: (MailAIText) -> Void

    @Environment(\.dismiss) private var dismiss
    @FocusState private var promptFocused: Bool
    @State private var prompt = ""
    @State private var tone: MailAITone?
    @State private var working = false
    @State private var problem: MailAIProblem?

    private var trimmedPrompt: String { prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canWrite: Bool { !working && (replying || !trimmedPrompt.isEmpty) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(replying ? MailStrings.writeAiPromptReply : MailStrings.writeAiPromptNew, text: $prompt, axis: .vertical)
                        .font(.inter(.body))
                        .lineLimit(3...8)
                        .focused($promptFocused)
                        .disabled(working)
                        .accessibilityIdentifier("ai-prompt")
                }
                Section {
                    FlowLayout(spacing: Tokens.Spacing.s) {
                        ForEach(MailAITone.choices(replying: replying)) { choice in
                            chip(toneLabel(choice), selected: tone == choice, id: "ai-tone-\(choice.rawValue)") {
                                tone = tone == choice ? nil : choice
                            }
                        }
                    }
                    .padding(.vertical, Tokens.Spacing.xs)
                } header: {
                    Text(MailStrings.writeAiTone)
                }
                if !written.isEmpty {
                    Section {
                        FlowLayout(spacing: Tokens.Spacing.s) {
                            ForEach(MailAIRewrite.allCases) { how in
                                chip(rewriteLabel(how), selected: false, id: "ai-rewrite-\(how.rawValue)") {
                                    Task { await run { try await rewrite(how) } }
                                }
                            }
                        }
                        .padding(.vertical, Tokens.Spacing.xs)
                    } header: {
                        Text(MailStrings.writeAiRewrite)
                    }
                }
                if let problem {
                    Text(problem.message)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Status.danger)
                        .accessibilityIdentifier("ai-problem")
                }
            }
            .pageSurface()
            .navigationTitle(MailStrings.writeAiTitle)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(CoreStrings.commonCancel) { dismiss() }.disabled(working)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if working {
                        ProgressView().accessibilityLabel(MailStrings.writeAiWorking)
                    } else {
                        Button(replying ? MailStrings.writeAiWriteReply : MailStrings.writeAiWriteEmail) {
                            let words = trimmedPrompt
                            let chosen = tone
                            Task { await run { try await write(words, chosen) } }
                        }
                        .disabled(!canWrite)
                        .accessibilityIdentifier("ai-write")
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(working)
        .onAppear { promptFocused = true }
    }

    private func chip(_ label: String, selected: Bool, id: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.inter(.subheadline, weight: .medium))
                .foregroundStyle(selected ? Tokens.Palette.primaryForeground : Tokens.Palette.foreground)
                .padding(.horizontal, Tokens.Spacing.m)
                .frame(height: 32)
                .background(selected ? Tokens.Palette.primary : Tokens.Palette.muted, in: Capsule())
        }
        .buttonStyle(.plain)
        .disabled(working)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier(id)
    }

    /// Runs one request: what came back goes into the body and the sheet closes.
    private func run(_ job: () async throws -> MailAIText) async {
        working = true
        problem = nil
        defer { working = false }
        do {
            let text = try await job()
            guard !text.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                problem = .failed
                return
            }
            onWritten(text)
            dismiss()
        } catch {
            problem = MailAIProblem.from(error)
        }
    }

    private func toneLabel(_ tone: MailAITone) -> String {
        switch tone {
        case .professional: return MailStrings.writeAiToneProfessional
        case .friendly: return MailStrings.writeAiToneFriendly
        case .casual: return MailStrings.writeAiToneCasual
        case .brief: return MailStrings.writeAiToneBrief
        }
    }

    private func rewriteLabel(_ how: MailAIRewrite) -> String {
        switch how {
        case .improve: return MailStrings.writeAiImprove
        case .shorten: return MailStrings.writeAiShorten
        case .expand: return MailStrings.writeAiExpand
        case .formalize: return MailStrings.writeAiFormalize
        case .makeFriendly: return MailStrings.writeAiFriendlier
        }
    }
}
