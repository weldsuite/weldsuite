import AVFoundation
import PhotosUI
import SwiftUI
import UIKit
import WeldCore
import WeldUI

// The payments the books could not place (Android `ui/QuestionScreens.kt`).

/// What was answered last, to take it back.
private struct Answered {
    let question: Question
    let text: String
    let lineIds: [String]
}

/// What was understood from the person's words or their photo, waiting for a yes.
private struct Understood {
    let idea: QuestionIdea
    let answer: QuestionAnswer
    let documentId: String?
}

/// The questions one at a time: the payment large, the question under it, and
/// answers a thumb can reach. A photo of the receipt answers most of them.
/// Every answer is booked at once and can be taken back.
struct QuestionsView: View {
    @Environment(Books.self) private var books
    @Environment(Toaster.self) private var toaster
    @State private var loaded = Loaded<QuestionList>()
    @State private var chosen: String?
    @State private var last: Answered?
    @State private var booking = false

    init() {}

    private var asked: [Question] { loaded.data?.questions ?? [] }
    private var current: Question? { asked.first { $0.id == chosen } ?? asked.first }

    var body: some View {
        LoadedContent(loaded, loadError: BooksStrings.questionsLoadError) {
            try await books.store.questions()
        } content: { list in
            VStack(spacing: 0) {
                if let last { lastAnswer(last) }
                if let current {
                    QuestionView(
                        question: current, busy: booking,
                        onSkip: asked.count > 1 ? { chosen = Questions.after(asked, current.id) } : nil,
                        onAnswer: { answer, receipt in book(current, answer, receipt: receipt) }
                    )
                    // Everything it holds belongs to this payment: the next question starts clean.
                    .id(current.id)
                } else {
                    ScrollView { empty(list) }
                }
            }
            .groupedBackground()
            .accessibilityElement(children: .contain)
            .tagged("questions")
        }
        .navigationTitle(title)
        .realtimeRefresh(books.env, topics: BooksTopics.banking) { await loaded.load() }
    }

    private var title: String {
        guard asked.count > 1, let index = asked.firstIndex(where: { $0.id == current?.id }) else { return BooksStrings.questionsTitle }
        return BooksStrings.questionsStep(index: String(index + 1), total: String(asked.count))
    }

    /// The answer just given, with the way back.
    private func lastAnswer(_ entry: Answered) -> some View {
        HStack(spacing: Tokens.Spacing.s) {
            LucideIcon(name: "lucide-circle-check", size: 18)
                .foregroundStyle(Tokens.Palette.agentInk)
            Text(entry.text)
                .font(.inter(.subheadline))
                .frame(maxWidth: .infinity, alignment: .leading)
            Button { undo(entry) } label: {
                Text(BooksStrings.questionsUndo)
                    .font(.inter(.subheadline, weight: .medium))
                    .padding(.horizontal, Tokens.Spacing.s)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(booking)
            .tagged("question-undo")
        }
        .padding(.leading, Tokens.Spacing.l)
        .padding(.trailing, Tokens.Spacing.s)
        .accessibilityElement(children: .contain)
        .tagged("question-answered")
    }

    private func empty(_ list: QuestionList) -> some View {
        BooksEmptyState(
            icon: "lucide-circle-check",
            title: BooksStrings.questionsEmptyTitle,
            description: list.others > 0 ? BooksStrings.questionsEmptyOthers(list.others) : BooksStrings.questionsEmptyDescription
        )
        .accessibilityElement(children: .contain)
        .tagged("questions-empty")
    }

    private func book(_ question: Question, _ answer: QuestionAnswer, receipt: HeldReceipt) {
        guard !booking else { return }
        booking = true
        // The answer takes the photo along, and hands it back when it could not be booked.
        let documentId = receipt.take()
        let next = Questions.after(asked, question.id)
        let store = books.store
        Task {
            defer { booking = false }
            do {
                let booked = try await store.answer(questionId: question.id, answer)
                if let documentId {
                    do {
                        try await store.attachReceipt(questionId: question.id, documentId: documentId)
                    } catch {
                        toaster.show(BooksStrings.questionsReceiptNotKept)
                    }
                }
                let text = Self.done(answer)
                last = Answered(question: question, text: text, lineIds: booked)
                AccessibilityNotification.Announcement(text).post()
                chosen = next
                loaded.update { list in
                    QuestionList(questions: list.questions.filter { !booked.contains($0.id) && $0.id != question.id }, others: list.others)
                }
            } catch {
                if let documentId { receipt.hold(documentId, in: store) }
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.questionsBookFailed))
            }
        }
    }

    private func undo(_ entry: Answered) {
        guard !booking else { return }
        booking = true
        let store = books.store
        Task {
            defer { booking = false }
            do {
                try await store.undoAnswer(lineIds: entry.lineIds)
            } catch {
                toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.questionsUndoFailed))
            }
            last = nil
            chosen = entry.question.id
            await loaded.load()
        }
    }

    /// What an answer did, in words.
    private static func done(_ answer: QuestionAnswer) -> String {
        switch answer.how {
        case "match": return BooksStrings.questionsBookedMatch
        case "private": return BooksStrings.questionsBookedPrivate
        case "transfer": return BooksStrings.questionsBookedTransfer
        default: return BooksStrings.questionsBooked(account: answer.accountName ?? "")
        }
    }
}

/// The receipt photographed for a question. One that no answer took along does
/// not wait in the inbox, where it could be booked once more: it is let go of on
/// request, and when its question is gone. It lives as long as the question's
/// view, so another tab or the scanner on top of it changes nothing.
private final class HeldReceipt {
    private var id: String?
    private var store: BooksStore?

    init() {}

    func hold(_ id: String, in store: BooksStore) {
        self.id = id
        self.store = store
    }

    func take() -> String? {
        defer { id = nil }
        return id
    }

    func letGo() {
        guard let id = take(), let store else { return }
        Task { try? await store.dropReceipt(documentId: id) }
    }

    deinit { letGo() }
}

/// One question.
private struct QuestionView: View {
    let question: Question
    let busy: Bool
    let onSkip: (() -> Void)?
    let onAnswer: (QuestionAnswer, HeldReceipt) -> Void

    @Environment(Books.self) private var books
    @State private var idea: QuestionIdea?
    @State private var understood: Understood?
    @State private var photo: UIImage?
    /// The receipt in the photo above: it goes with whatever answer is given.
    @State private var receipt = HeldReceipt()
    @State private var reading = false
    @State private var thinking = false
    @State private var problem: String?
    @State private var other = false
    @State private var words = ""
    @State private var showCamera = false
    @State private var showGallery = false
    @State private var photoItem: PhotosPickerItem?

    private var waiting: Bool { busy || reading || thinking }

    var body: some View {
        GeometryReader { page in
            ScrollView {
                VStack(spacing: 0) {
                    payment
                    Spacer(minLength: Tokens.Spacing.xl)
                    VStack(spacing: Tokens.Spacing.s) {
                        lead
                        answers.disabled(waiting)
                    }
                }
                .padding(Tokens.Spacing.l)
                .frame(minHeight: page.size.height)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        // Only a payment nobody knows needs a guess; without one the answers stand as they are.
        .task {
            if question.kind == "new", idea == nil { idea = try? await books.store.think(questionId: question.id) }
        }
        .fullScreenCover(isPresented: $showCamera) {
            ReceiptPhotoCamera { image in
                showCamera = false
                if let image { read(image) }
            }
            .ignoresSafeArea()
        }
        .photosPicker(isPresented: $showGallery, selection: $photoItem, matching: .images)
        .onChange(of: photoItem) { _, item in
            guard let item else { return }
            photoItem = nil
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                read(data.flatMap { UIImage(data: $0) })
            }
        }
    }

    // MARK: What it shows

    /// The payment itself: who, how much, when; or the photo of its receipt.
    private var payment: some View {
        VStack(spacing: Tokens.Spacing.s) {
            if let photo {
                Image(uiImage: photo)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: 260)
                    .accessibilityLabel(BooksStrings.scanReceipt)
                    .tagged("question-photo")
            }
            Text(question.name ?? BooksStrings.questionsSomeone)
                .font(.inter(.headline))
            Text(money(question.amount))
                .font(photo == nil ? .inter(.largeTitle, weight: .medium) : .inter(.title2, weight: .medium))
                .monospacedDigit()
                .tagged("question-amount")
            Text(books.date(question.date))
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, Tokens.Spacing.xl)
    }

    /// What the assistant asks or understood, and what to know with it.
    private var lead: some View {
        HStack(alignment: .top, spacing: Tokens.Spacing.m) {
            Group {
                if reading || thinking {
                    ProgressView()
                } else {
                    LucideIcon(name: "lucide-sparkles", size: 22).foregroundStyle(Tokens.Palette.agentInk)
                }
            }
            .frame(width: 24, height: 28)
            VStack(alignment: .leading, spacing: 4) {
                Text(headline)
                    .font(.inter(.title3, weight: .medium))
                    .tagged("question-text")
                ForEach(lines, id: \.self) { line in
                    Text(line)
                        .font(.inter(.subheadline))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.bottom, Tokens.Spacing.m)
    }

    private var headline: String { understood.map { heard($0) } ?? questionText }

    private var lines: [String] {
        if reading { return [BooksStrings.questionsReading] }
        if let understood { return receiptNotes(understood) }
        return notes
    }

    @ViewBuilder
    private var answers: some View {
        if reading {
            EmptyView()
        } else if let understood {
            confirm(understood)
        } else {
            if let yes = Questions.yes(question), !other {
                ActionButton(yesLabel, look: .main, tag: "question-yes") { give(yes) }
                ActionButton(BooksStrings.questionsNo, tag: "question-no") { other = true }
            } else {
                otherAnswers
            }
            ownWords
            if let onSkip { quiet(BooksStrings.questionsSkip, tag: "question-skip") { receipt.letGo(); onSkip() } }
        }
    }

    @ViewBuilder
    private func confirm(_ sure: Understood) -> some View {
        ActionButton(sure.documentId == nil ? BooksStrings.questionsConfirm : BooksStrings.questionsGood, look: .main, tag: "question-good") {
            give(sure.answer)
        }
        if sure.documentId != nil {
            ActionButton(BooksStrings.questionsAgain, tag: "question-again") { takePhoto() }
        }
        quiet(BooksStrings.questionsBack, tag: "question-back") {
            receipt.letGo()
            understood = nil
            photo = nil
        }
    }

    /// Every answer but "Yes": a photo of the receipt, the accounts that fit, private, a transfer.
    @ViewBuilder
    private var otherAnswers: some View {
        // Money that came in has no receipt to photograph.
        if !question.moneyIn {
            ActionButton(BooksStrings.questionsTakePhoto, icon: "lucide-camera", look: .main, tag: "question-camera") { takePhoto() }
        }
        ForEach(Questions.choices(question, idea)) { account in
            ActionButton(account.name, tag: "question-choice") { give(Questions.category(question, account)) }
        }
        ActionButton(BooksStrings.questionsPrivate, tag: "question-private") { give(Questions.ownMoney(question)) }
        if question.kind != "transfer" {
            ActionButton(BooksStrings.questionsTransferAnswer, tag: "question-transfer") { give(QuestionAnswer(how: "transfer")) }
        }
        if !question.moneyIn {
            quiet(BooksStrings.questionsChoosePhoto, tag: "question-gallery") { showGallery = true }
        }
    }

    /// A field for the person's own words.
    private var ownWords: some View {
        WeldUI.FormField(
            BooksStrings.questionsOwnWords, tag: "question-words",
            text: Binding(get: { words }, set: { words = String($0.prefix(500)) }),
            trailing: {
                Button { say() } label: {
                    LucideIcon(name: "lucide-send", size: 20)
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(words.isBlank)
                .accessibilityLabel(BooksStrings.questionsSend)
                .tagged("question-send")
            }
        )
        .submitLabel(.send)
        .onSubmit { say() }
    }

    private func quiet(_ label: String, tag: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.inter(.subheadline, weight: .medium))
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .tagged(tag)
    }

    // MARK: What it does

    /// The camera, or the photos on a phone without one (a simulator) or where it may not be used.
    private func takePhoto() {
        guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
            showGallery = true
            return
        }
        Task {
            if await AVCaptureDevice.requestAccess(for: .video) { showCamera = true } else { showGallery = true }
        }
    }

    private func give(_ answer: QuestionAnswer) { onAnswer(answer, receipt) }

    private func read(_ image: UIImage?) {
        receipt.letGo()
        problem = nil
        understood = nil
        photo = image
        guard let bytes = image.flatMap({ ScanImages.jpeg($0) }) else {
            problem = BooksStrings.questionsUnread
            return
        }
        reading = true
        let store = books.store
        Task {
            do {
                let file = LocalFile(bytes: bytes, fileName: OfflineQueue.receiptFileName(mimeType: "image/jpeg"), mimeType: "image/jpeg")
                let id = try await store.uploadReceipt(file)
                receipt.hold(id, in: store)
                try await store.processDocument(id: id)
                let thought = try await store.think(questionId: question.id, documentId: id)
                if let answer = Questions.understood(thought, question) {
                    understand(Understood(idea: thought, answer: answer, documentId: id))
                } else {
                    // It says something, but not what: the person's words still can, and the receipt goes with them.
                    problem = BooksStrings.questionsReceiptUnclear
                }
            } catch {
                receipt.letGo()
                problem = BooksStrings.questionsUnread
            }
            reading = false
        }
    }

    private func say() {
        let text = words.trimmed
        guard !text.isEmpty, !waiting else { return }
        problem = nil
        thinking = true
        let store = books.store
        Task {
            let thought = try? await store.think(questionId: question.id, words: text)
            if let thought, let answer = Questions.understood(thought, question) {
                understand(Understood(idea: thought, answer: answer, documentId: nil))
            } else {
                problem = BooksStrings.questionsNotUnderstood
            }
            thinking = false
        }
    }

    private func understand(_ next: Understood) {
        understood = next
        AccessibilityNotification.Announcement(heard(next)).post()
    }

    // MARK: The words

    private func money(_ amount: Decimal, currency: String? = nil) -> String {
        books.money(amount, currency: currency ?? question.currency.nilIfBlank)
    }

    /// The question in one sentence.
    private var questionText: String {
        let name = question.name ?? BooksStrings.questionsSomeone
        let account = question.account?.name ?? ""
        switch question.kind {
        case "match": return matchText(name)
        case "transfer": return BooksStrings.questionsTransfer
        case "rule": return BooksStrings.questionsRule(account: account)
        case "price_change":
            return BooksStrings.questionsPriceChange(
                name: name, from: money(abs(question.changeFrom ?? 0)), to: money(abs(question.changeTo ?? 0))
            )
        case "usual": return BooksStrings.questionsUsual(name: name, account: account)
        default: return question.moneyIn ? BooksStrings.questionsNewIn(name: name) : BooksStrings.questionsNewOut(name: name)
        }
    }

    private func matchText(_ name: String) -> String {
        let with = question.match?.contactName?.nilIfBlank ?? name
        let number = question.match?.number ?? ""
        switch question.match?.type {
        case "invoice": return BooksStrings.questionsMatchInvoice(name: with, number: number)
        case "bill": return BooksStrings.questionsMatchBill(number: number, name: with)
        case "deposit": return BooksStrings.questionsMatchDeposit
        default: return BooksStrings.questionsMatchPayment(name: with)
        }
    }

    /// "Yes" names the account when it books to one.
    private var yesLabel: String {
        guard let account = question.account, question.kind != "match", question.kind != "transfer" else { return BooksStrings.questionsYes }
        return BooksStrings.questionsYesBook(account: account.name)
    }

    /// What was understood: a receipt's own words, or the account it goes to.
    private func heard(_ sure: Understood) -> String {
        switch sure.answer.how {
        case "private": return BooksStrings.questionsUnderstoodPrivate
        case "transfer": return BooksStrings.questionsUnderstoodTransfer
        default:
            if sure.documentId != nil, !sure.idea.why.isBlank { return sure.idea.why }
            return BooksStrings.questionsUnderstood(account: sure.answer.accountName ?? "")
        }
    }

    private func receiptNotes(_ sure: Understood) -> [String] {
        guard let receipt = sure.idea.receipt else { return [] }
        var notes: [String] = []
        if let total = receipt.total, !receipt.matches {
            notes.append(BooksStrings.questionsOtherAmount(amount: money(total, currency: receipt.currency), payment: money(abs(question.amount))))
        }
        if let account = sure.answer.accountName { notes.append(BooksStrings.questionsReceiptAccount(account: account)) }
        if let vatBack = receipt.vatBack { notes.append(BooksStrings.questionsVatBack(amount: money(vatBack), tax: books.labels.tax)) }
        notes.append(BooksStrings.questionsReceiptKept)
        return notes
    }

    /// What to know before answering, a line each.
    private var notes: [String] {
        var notes: [String] = []
        if let problem { notes.append(problem) }
        if question.hasDocument {
            notes.append(BooksStrings.questionsHasDocument)
        } else if question.kind == "new", !question.moneyIn {
            notes.append(BooksStrings.questionsNoDocument)
        }
        if let idea, idea.action == "category", let account = idea.account { notes.append(BooksStrings.questionsIdea(account: account.name)) }
        if !question.alsoLineIds.isEmpty { notes.append(BooksStrings.questionsAlso(question.alsoLineIds.count)) }
        return notes
    }
}

/// The camera, for a photo of a receipt (SwiftUI has no camera view of its own).
private struct ReceiptPhotoCamera: UIViewControllerRepresentable {
    let onImage: (UIImage?) -> Void

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(onImage: onImage) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let onImage: (UIImage?) -> Void

        init(onImage: @escaping (UIImage?) -> Void) {
            self.onImage = onImage
        }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            onImage(info[.originalImage] as? UIImage)
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            onImage(nil)
        }
    }
}
