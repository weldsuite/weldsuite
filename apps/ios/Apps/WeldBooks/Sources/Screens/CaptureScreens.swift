import PDFKit
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import WeldCore
import WeldUI

// The receipt scanner and the quick expense (Android `ui/CaptureScreens.kt`).
//
// A captured receipt is kept in the offline queue's folder at once
// (`books.queue.keep`), so the forms it goes on to, and the queue, find it by
// its file name (`QueuedReceipt.path`). The scanner owns that file until it
// hands it to a form, queues it, or drops it.

// MARK: - Scanner

/// What the scanner is doing with the receipt it has.
private enum ScanStatus {
    case idle, uploading, reading, ready, failed, offline
}

/// A receipt on this phone, kept in the offline queue's folder.
private struct ScanCapture {
    let receipt: QueuedReceipt
    /// The photo, or a PDF's first page, as shown.
    let preview: UIImage?
    /// The company it was captured for: the open books could change before it is queued.
    let entityId: String?
}

/// The receipt scanner: the camera (`ScanCamera.swift`) with a photo or a PDF
/// beside it, then upload and OCR, so the bill or quick expense form opens filled in. If OCR
/// fails the receipt still attaches. Offline, a quick expense takes the photo
/// along; leaving any other way keeps it in the offline queue.
struct ScanView: View {
    @Environment(Books.self) private var books
    @Environment(BooksNavigator.self) private var navigator

    @State private var captured: ScanCapture?
    @State private var status: ScanStatus = .idle
    @State private var documentId: String?
    @State private var prefill: BillPrefill?
    @State private var failure: String?
    @State private var request = 0
    @State private var camera = ReceiptCamera()
    /// Counts the captures that failed: the hint says so for a moment after each.
    @State private var failures = 0
    @State private var showsFailure = false
    @State private var choosingPhoto = false
    @State private var photoItem: PhotosPickerItem?
    @State private var choosingPdf = false
    /// A receipt captured offline that no quick expense took along: leaving keeps it in the queue.
    @State private var unsaved: ScanCapture?
    /// The receipt went on to a form, which has the file now.
    @State private var handedOver = false
    @State private var finished = false

    init() {}

    private var busy: Bool { status == .uploading || status == .reading }

    var body: some View {
        NavigationStack {
            ZStack {
                Color.black.ignoresSafeArea()
                if let captured {
                    review(captured).transition(.opacity)
                } else {
                    finder.transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.2), value: captured == nil)
            .navigationTitle(captured == nil ? "" : BooksStrings.scanReceipt)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar { header }
        }
        // As every camera: dark, so the picture stands out.
        .preferredColorScheme(.dark)
        .photosPicker(isPresented: $choosingPhoto, selection: $photoItem, matching: .images)
        .onChange(of: photoItem) { _, item in
            guard let item else { return }
            photoItem = nil
            Task {
                guard let data = try? await item.loadTransferable(type: Data.self), let image = UIImage(data: data) else {
                    captureFailed()
                    return
                }
                take(image)
            }
        }
        .fileImporter(isPresented: $choosingPdf, allowedContentTypes: [.pdf]) { result in
            guard case let .success(url) = result else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url), !data.isEmpty else {
                captureFailed()
                return
            }
            let page = PDFDocument(data: data)?.page(at: 0)
            capture(data, mimeType: "application/pdf", preview: page?.thumbnail(of: CGSize(width: 1200, height: 1200), for: .cropBox))
        }
        .task { await camera.start() }
        .onDisappear {
            camera.stop()
            finish()
        }
    }

    @ToolbarContentBuilder
    private var header: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button {
                leave()
            } label: {
                Image("lucide-x")
            }
            .tint(Tokens.Palette.ink)
            .accessibilityLabel(BooksStrings.scanCloseScanner)
            .tagged("back")
        }
        if captured != nil {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    retake()
                } label: {
                    Image("lucide-refresh-cw")
                }
                .tint(Tokens.Palette.ink)
                .accessibilityLabel(BooksStrings.scanRetake)
                .tagged("scan-retake")
            }
        } else if camera.phase == .running, camera.hasLight {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    camera.switchLight()
                } label: {
                    Image("lucide-zap")
                }
                .tint(camera.lightOn ? PlatformColors.primaryGlass : Tokens.Palette.ink)
                .accessibilityLabel(camera.lightOn ? BooksStrings.scanFlashOn : BooksStrings.scanFlashOff)
                .tagged("scan-light")
            }
        }
    }

    // MARK: Finding a receipt

    private var finder: some View {
        ZStack {
            CameraPicture(camera: camera)
                .ignoresSafeArea()
            VStack(spacing: Tokens.Spacing.l) {
                Group {
                    if camera.phase == .denied {
                        cameraNeeded
                    } else {
                        ScanFrame()
                            .stroke(.white, style: StrokeStyle(lineWidth: 4, lineCap: .round))
                            .padding(.horizontal, 36)
                            .padding(.top, Tokens.Spacing.l)
                            .opacity(camera.outline == nil ? 1 : 0)
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                Text(showsFailure ? BooksStrings.scanCaptureFailed : BooksStrings.scanAlignHint)
                    .font(.inter(size: 15, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .padding(.horizontal, Tokens.Spacing.l)
                    .frame(minHeight: 40)
                    .scanGlass(Capsule(), interactive: false)
                    .opacity(showsFailure || (camera.phase == .running && camera.outline == nil) ? 1 : 0)
                    .animation(.easeOut(duration: 0.2), value: showsFailure)
                    .task(id: failures) {
                        guard failures > 0 else { return }
                        showsFailure = true
                        AccessibilityNotification.Announcement(BooksStrings.scanCaptureFailed).post()
                        try? await Task.sleep(for: .seconds(3))
                        if !Task.isCancelled { showsFailure = false }
                    }
                HStack {
                    ScanRoundButton(icon: "lucide-image", label: BooksStrings.scanPickFromGallery, tag: "scan-gallery") { choosingPhoto = true }
                    Spacer()
                    ScanShutter(busy: camera.taking) { shoot() }
                        .disabled(camera.phase != .running || camera.taking)
                    Spacer()
                    ScanRoundButton(icon: "lucide-file-text", label: BooksStrings.scanPickPdf, tag: "scan-pdf") { choosingPdf = true }
                }
                .frame(maxWidth: 420)
                .padding(.horizontal, 36)
                .padding(.bottom, Tokens.Spacing.l)
            }
        }
    }

    /// The camera isn't allowed: why it is needed, and the way to the phone's settings.
    private var cameraNeeded: some View {
        VStack(spacing: Tokens.Spacing.m) {
            LucideIcon(name: "lucide-camera", size: 28)
                .foregroundStyle(Tokens.Palette.foreground)
                .frame(width: 72, height: 72)
                .scanGlass(Circle(), interactive: false)
            Text(BooksStrings.scanCameraNeeded)
                .font(.inter(size: 18, weight: .semibold))
                .foregroundStyle(Tokens.Palette.foreground)
            Text(BooksStrings.scanCameraDescription)
                .font(.inter(.subheadline))
                .foregroundStyle(Tokens.Palette.mutedForeground)
                .multilineTextAlignment(.center)
            ScanWideButton(title: BooksStrings.scanGrantPermission, icon: "lucide-settings", primary: true, tag: "scan-grant-permission") { openSettings() }
                .fixedSize()
                .padding(.top, Tokens.Spacing.s)
        }
        .padding(.horizontal, 40)
    }

    // MARK: Reviewing it

    private func review(_ capture: ScanCapture) -> some View {
        VStack(spacing: Tokens.Spacing.m) {
            preview(capture)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(.vertical, Tokens.Spacing.s)
            statusLine
            ScanWideButton(title: BooksStrings.scanQuickExpense, icon: "lucide-credit-card", primary: true, tag: "scan-quick-expense") {
                continueTo(bill: false)
            }
            .disabled(busy)
            // A bill is only made online; offline the photo goes with a quick expense.
            ScanWideButton(title: BooksStrings.scanCreateBill, icon: "lucide-file-text", tag: "scan-create-bill") { continueTo(bill: true) }
                .disabled(busy || status == .offline)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.bottom, Tokens.Spacing.s)
    }

    @ViewBuilder
    private func preview(_ capture: ScanCapture) -> some View {
        if let image = capture.preview {
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .clipShape(RoundedRectangle(cornerRadius: Tokens.Radius.xlarge, style: .continuous))
                .accessibilityLabel(BooksStrings.scanReceipt)
                .tagged("scan-preview")
        } else {
            VStack(spacing: Tokens.Spacing.m) {
                LucideIcon(name: "lucide-file-text", size: 28)
                    .foregroundStyle(Tokens.Palette.foreground)
                    .frame(width: 72, height: 72)
                    .scanGlass(Circle(), interactive: false)
                Text(BooksStrings.scanPdfSelected)
                    .font(.inter(.subheadline))
                    .foregroundStyle(Tokens.Palette.mutedForeground)
            }
        }
    }

    /// How far the receipt is, on one piece of glass above the buttons.
    @ViewBuilder
    private var statusLine: some View {
        switch status {
        case .idle: EmptyView()
        case .uploading: statusGlass(BooksStrings.scanUploading)
        case .reading: statusGlass(BooksStrings.scanReading)
        case .ready: statusGlass(summary, icon: "lucide-circle-check", color: Tokens.Status.success)
        case .failed: statusGlass(failure ?? BooksStrings.scanOcrFailed, icon: "lucide-triangle-alert", color: Tokens.Status.warning)
        case .offline: statusGlass(BooksStrings.scanOfflineBanner, icon: "lucide-info", color: Tokens.Status.info)
        }
    }

    /// Without an icon it is busy.
    private func statusGlass(_ text: String, icon: String? = nil, color: Color = Tokens.Palette.foreground) -> some View {
        HStack(spacing: Tokens.Spacing.m) {
            Group {
                if let icon {
                    LucideIcon(name: icon, size: 20).foregroundStyle(color)
                } else {
                    ProgressView()
                }
            }
            .frame(width: 20, height: 20)
            Text(text)
                .font(.inter(size: 15))
                .foregroundStyle(Tokens.Palette.foreground)
                .fixedSize(horizontal: false, vertical: true)
                // Room for two lines, so the receipt stays where it is when it has been read.
                .frame(maxWidth: .infinity, minHeight: 38, alignment: .leading)
        }
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, 12)
        .scanGlass(RoundedRectangle(cornerRadius: 24, style: .continuous), interactive: false)
        .accessibilityElement(children: .combine)
    }

    /// "Found Albert Heijn · €12.40. Review on the next screen."
    private var summary: String {
        guard let prefill else { return BooksStrings.scanAttached }
        let currency = prefill.currency ?? books.currency
        let amount: Decimal? = prefill.total ?? prefill.subtotal
        let parts: [String?] = [prefill.contactName, amount.map { books.money($0, currency: currency) }]
        let found = parts.compactMap { $0 }
        return found.isEmpty ? BooksStrings.scanExtracted : BooksStrings.scanFound(summary: found.joined(separator: " · "))
    }

    // MARK: Camera

    private func captureFailed() { failures += 1 }

    private func shoot() {
        Task {
            if let image = await camera.take() {
                take(image)
            } else if captured == nil, !finished {
                captureFailed()
            }
        }
    }

    private func openSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
    }

    // MARK: Capture, upload and read

    /// A photo made at most 2000 px on its long side, as JPEG.
    private func take(_ image: UIImage) {
        guard let data = ScanImages.jpeg(image) else {
            captureFailed()
            return
        }
        capture(data, mimeType: "image/jpeg", preview: UIImage(data: data))
    }

    private func capture(_ data: Data, mimeType: String, preview: UIImage?) {
        let kept: QueuedReceipt
        do {
            kept = try books.queue.keep(data, mimeType: mimeType)
        } catch {
            captureFailed()
            return
        }
        process(ScanCapture(receipt: kept, preview: preview, entityId: books.store.entityId), data: data)
    }

    private func process(_ next: ScanCapture, data: Data) {
        request += 1
        let current = request
        if let previous = captured { discard(previous) }
        camera.stop()
        unsaved = nil
        captured = next
        documentId = nil
        prefill = nil
        failure = nil
        if !books.queue.isOnline {
            unsaved = next
            status = .offline
            return
        }
        status = .uploading
        let store = books.store
        Task {
            var uploaded: String?
            do {
                let id = try await store.uploadReceipt(LocalFile(bytes: data, fileName: next.receipt.fileName, mimeType: next.receipt.mimeType))
                uploaded = id
                guard current == request else { return }
                documentId = id
                status = .reading
                try await store.processDocument(id: id)
                let read = try await store.billFromDocument(id: id)
                guard current == request else { return }
                prefill = read
                status = .ready
            } catch {
                guard current == request else { return }
                status = .failed
                failure = Self.failureText(error, uploaded: uploaded != nil)
            }
        }
    }

    /// Why the receipt couldn't be read: not stored at all, no AI credits (402), too large, or anything else.
    private static func failureText(_ error: Error, uploaded: Bool) -> String {
        if !uploaded { return BooksStrings.scanUploadFailed }
        let failure = BooksError.from(error)
        if failure.api.status == 402 { return BooksStrings.scanOcrNoCredits }
        if failure.message?.lowercased().contains("too large") == true { return BooksStrings.scanOcrTooLarge }
        return BooksStrings.scanOcrFailed
    }

    private func retake() {
        request += 1
        if let captured { discard(captured) }
        unsaved = nil
        captured = nil
        status = .idle
        Task { await camera.start() }
    }

    /// On to the quick expense or a new bill, which take the receipt along.
    private func continueTo(bill: Bool) {
        guard let captured else { return }
        unsaved = nil
        handedOver = true
        finished = true
        let path = captured.receipt.path
        let type = captured.receipt.mimeType
        navigator.continueFromScan(
            bill
                ? .newBill(documentId: documentId, receipt: path, receiptType: type)
                : .quickExpense(documentId: documentId, receipt: path, receiptType: type)
        )
    }

    private func leave() {
        finish()
        navigator.closeScanner()
    }

    /// Leaving: a receipt captured offline goes to the queue; any other is dropped (it was stored, or couldn't be).
    private func finish() {
        guard !finished else { return }
        finished = true
        if handedOver { return }
        if let unsaved {
            books.queue.addDocument(workspaceId: books.workspaceId, entityId: unsaved.entityId, receipt: unsaved.receipt)
        } else if let captured {
            discard(captured)
        }
    }

    private func discard(_ capture: ScanCapture) {
        try? FileManager.default.removeItem(at: books.queue.fileURL(capture.receipt))
    }
}

/// A photo made smaller for upload: at most 2000 px on its long side, JPEG at 0.7.
@MainActor
private enum ScanImages {
    static let maxSide: CGFloat = 2000

    static func jpeg(_ image: UIImage) -> Data? {
        let width = image.size.width * image.scale
        let height = image.size.height * image.scale
        let longest = max(width, height)
        guard longest > 0 else { return nil }
        let factor = min(1, maxSide / longest)
        let size = CGSize(width: max(1, (width * factor).rounded()), height: max(1, (height * factor).rounded()))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        return resized.jpegData(compressionQuality: 0.7)
    }
}

// MARK: - Quick expense

/// A quick-expense category in words.
private func categoryLabel(_ key: String) -> String {
    switch key {
    case "food": return BooksStrings.expenseQuickFood
    case "transport": return BooksStrings.expenseQuickTransport
    case "office": return BooksStrings.expenseQuickOffice
    case "travel": return BooksStrings.expenseQuickTravel
    case "supplies": return BooksStrings.expenseQuickSupplies
    case "utilities": return BooksStrings.expenseQuickUtilities
    case "insurance": return BooksStrings.expenseQuickInsurance
    default: return BooksStrings.expenseQuickOther
    }
}

private func categoryIcon(_ key: String) -> (name: String, color: Color) {
    switch key {
    case "food": return ("lucide-utensils", TileColors.red)
    case "transport": return ("lucide-car", TileColors.blue)
    case "office": return ("lucide-briefcase", TileColors.indigo)
    case "travel": return ("lucide-plane", TileColors.cyan)
    case "supplies": return ("lucide-package", TileColors.violet)
    case "utilities": return ("lucide-zap", TileColors.amber)
    case "insurance": return ("lucide-shield", TileColors.green)
    default: return ("lucide-layout-grid", TileColors.slate)
    }
}

/// What a scan keeps for the save: the matched supplier, the currency, and the lines when they carry several rates.
private struct QuickExpenseScan {
    var vendorName: String?
    var contactId: String?
    var currency: String?
    /// The amount as it was filled in from the receipt.
    var total: String?
    var lines: [PrefillLine]?
    var rates: [Decimal]
}

/// Reading the scanned receipt the expense starts from.
private enum QuickExpenseReading {
    case idle, loading, ready, failed
}

/// The fastest way from a receipt to a booked cost: what was paid, VAT
/// included, saved as a bill that is approved and paid at once. Offline it
/// goes to the queue.
struct QuickExpenseView: View {
    let documentId: String?
    let receipt: String?
    let receiptType: String?

    @Environment(Books.self) private var books
    @Environment(Toaster.self) private var toaster
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize
    /// The line a category's name stands on.
    @ScaledMetric(relativeTo: .footnote) private var categoryHeight: CGFloat = 16

    @State private var amount = ""
    @State private var category = "other"
    @FocusState private var typingAmount: Bool
    @State private var vendor = ""
    /// The supplier picked from the contacts, for as long as the name stays theirs.
    @State private var picked: Contact?
    @State private var details = ""
    @State private var date = Days.today()
    /// Nil until typed (or read from the receipt): the country's default rate.
    @State private var taxRate: String?
    @State private var accrueUseTax = false
    @State private var taxCode = UsRules.defaultTaxCode
    /// Nil until chosen: the usual way a receipt is paid.
    @State private var method: String?
    @State private var accounts: [GlAccount] = []
    @State private var accountId = ""
    @State private var accountTouched = false
    @State private var scanned: QuickExpenseScan?
    @State private var saving = false
    @State private var storedDocument: String?
    @State private var amountError: String?
    @State private var reading: QuickExpenseReading

    init(documentId: String?, receipt: String?, receiptType: String?) {
        self.documentId = documentId
        self.receipt = receipt
        self.receiptType = receiptType
        _storedDocument = State(initialValue: documentId)
        _reading = State(initialValue: documentId == nil ? .idle : .loading)
    }

    private var isUs: Bool { books.isUs }
    private var online: Bool { books.queue.isOnline }
    private var defaultRate: String { Jurisdictions.defaultTaxRate(books.code) }
    private var rateText: String { taxRate ?? defaultRate }
    private var chosenMethod: String { method ?? Payments.defaultExpenseMethod(isUs: isUs) }
    /// A scanned receipt counts: it would have to be scanned again.
    private var typed: Bool { documentId != nil || receipt != nil || [amount, vendor, details].contains { !$0.isBlank } }

    /// The account picked, else the one the category suggests ("" books to the default expense account).
    private var chosenAccountId: String {
        if accountTouched { return accountId }
        return ExpenseCategories.accountFor(category, accounts)?.id ?? ""
    }

    /// Booked per receipt line while the scanned total stands; editing it falls back to one rate.
    private var mixedRates: [Decimal]? {
        guard let scanned, scanned.lines != nil, amount == scanned.total else { return nil }
        return scanned.rates
    }

    var body: some View {
        FormPage(tag: "quick-expense") {
            VStack(spacing: 0) {
                if !online {
                    Banner(BooksStrings.expenseQuickOfflineBanner, tone: "warning")
                }
                readingBanner
            }
            .padding(.top, Tokens.Spacing.s)
            amountField
            LocalReceiptPreview(path: receipt, mimeType: receiptType)
            categoryFields
            detailFields
        }
        .navigationTitle(BooksStrings.expenseQuickTitle)
        .formSave(online ? BooksStrings.expenseQuickSave : BooksStrings.expenseQuickQueue, tag: "expense-save", saving: saving, action: save)
        .asksBeforeLeaving(typed: typed)
        .task(id: online) { await loadAccounts() }
        .task { await readReceipt() }
    }

    @ViewBuilder
    private var readingBanner: some View {
        switch reading {
        case .idle:
            EmptyView()
        case .loading:
            Banner(BooksStrings.expenseQuickOcrLoading)
        case .ready:
            Banner(BooksStrings.expenseQuickOcrReady, tone: "success")
        case .failed:
            Banner(BooksStrings.expenseQuickOcrFailed, tone: "warning")
        }
    }

    private var amountField: some View {
        VStack(spacing: Tokens.Spacing.xs) {
            Text(BooksStrings.expenseQuickAmount)
                .font(.inter(size: 14))
                .foregroundStyle(Tokens.Palette.mutedForeground)
            let sign = currencySign(books.currency, locale: books.locale)
            HStack(alignment: .firstTextBaseline, spacing: Tokens.Spacing.s) {
                if sign.before { amountSign(sign.text) }
                TextField(
                    books.typed("0.00"),
                    text: Binding(get: { amount }, set: { value in
                        amount = value
                        amountError = nil
                    })
                )
                .monospacedDigit()
                .keyboardType(.decimalPad)
                .focused($typingAmount)
                // As wide as what is in it, so the sign stays beside it.
                .fixedSize()
                .tagged("expense-amount")
                if !sign.before { amountSign(sign.text) }
            }
            .font(.inter(size: 44, weight: .semibold))
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
            .onTapGesture { typingAmount = true }
            Text(amountHint)
                .font(.inter(size: 14))
                .monospacedDigit()
                .foregroundStyle(amountError == nil ? Tokens.Palette.mutedForeground : Tokens.Status.danger)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, Tokens.Spacing.l)
        .padding(.vertical, Tokens.Spacing.l)
    }

    private func amountSign(_ text: String) -> some View {
        Text(text)
            .foregroundStyle(amount.isEmpty ? Tokens.Palette.mutedForeground.opacity(0.5) : Tokens.Palette.foreground)
            .accessibilityHidden(true)
    }

    /// The error, else what the tax in the amount is (or, in the US, that tax paid is part of the cost).
    private var amountHint: String {
        if let amountError { return amountError }
        if isUs { return BooksStrings.expenseQuickAmountHintUs }
        let rate = Amounts.parse(rateText.orIfBlank("0"), decimalPoint: books.decimalPoint)
        let total = Amounts.parse(amount.orIfBlank("0"), decimalPoint: books.decimalPoint)
        let tax = QuickExpense.split(total, rate: rate).tax
        return BooksStrings.expenseQuickAmountHint(amount: books.money(tax), tax: books.labels.tax, rate: Amounts.percent(rate))
    }

    private var categoryFields: some View {
        FormGroup(BooksStrings.expenseQuickCategory) {
            let columns = textSize.isAccessibilitySize ? 2 : 4
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: Tokens.Spacing.s), count: columns), spacing: Tokens.Spacing.s) {
                ForEach(ExpenseCategories.all, id: \.self) { key in
                    categoryButton(key)
                }
            }
            if !accounts.isEmpty {
                Dropdown(
                    BooksStrings.expenseQuickAccount,
                    value: chosenAccountId,
                    options: accountChoices,
                    tag: "expense-account"
                ) { id in
                    accountId = id
                    accountTouched = true
                }
            }
        }
    }

    private var accountChoices: [Choice] {
        [Choice("", BooksStrings.expenseQuickDefaultAccount)] + accounts.map { account in Choice(account.id, "\(account.code) \(account.name)") }
    }

    private func categoryButton(_ key: String) -> some View {
        let selected = key == category
        let shape = RoundedRectangle(cornerRadius: 12, style: .continuous)
        let icon = categoryIcon(key)
        return Button {
            category = key
        } label: {
            VStack(spacing: 6) {
                IconTile(icon: icon.name, color: icon.color, size: 36)
                Text(categoryLabel(key))
                    .font(.inter(size: 13, weight: selected ? .medium : .regular))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    // A name that shrinks keeps its icon in line with the others.
                    .frame(height: categoryHeight)
            }
            .padding(.horizontal, 4)
            .padding(.vertical, Tokens.Spacing.s)
            .frame(maxWidth: .infinity, minHeight: 84)
            .background(Tokens.Palette.card, in: shape)
            .overlay {
                shape.strokeBorder(selected ? Tokens.Palette.ink : Tokens.Palette.mutedForeground.opacity(0.35), lineWidth: selected ? 2 : 1)
            }
            .contentShape(shape)
        }
        .buttonStyle(FormPressStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
        .tagged("category-\(key)")
    }

    private var detailFields: some View {
        FormGroup(BooksStrings.expenseQuickDetails) {
            ContactNameField(
                label: books.labels.supplier, role: "supplier", text: $vendor, placeholder: BooksStrings.expenseQuickVendorPlaceholder,
                tag: "expense-vendor", movesUp: true, onPick: { picked = $0 }
            )
            DateField(BooksStrings.expenseQuickDate, value: $date, tag: "expense-date")
            taxFields
            Dropdown(
                BooksStrings.expenseQuickPaidWith,
                value: chosenMethod,
                options: Payments.methods(isUs: isUs).filter { $0 != "manual" }.map { Choice($0, paymentMethodLabel($0)) },
                tag: "expense-method"
            ) { method = $0 }
            FormField(
                BooksStrings.expenseQuickDescription,
                text: $details,
                placeholder: BooksStrings.expenseQuickDescriptionPlaceholder,
                lines: 3
            )
        }
    }

    /// US: use tax accrued with a tax code. Elsewhere the VAT rate, or the receipt's rates when it has several.
    @ViewBuilder
    private var taxFields: some View {
        if isUs {
            SwitchRow(BooksStrings.expenseQuickAccrueUseTax, isOn: $accrueUseTax, helper: BooksStrings.expenseQuickAccrueUseTaxHint)
            if accrueUseTax {
                Dropdown(BooksStrings.salesTaxTaxCode, value: taxCode, options: UsRules.taxCodes.map { Choice($0, taxCodeLabel($0)) }) { taxCode = $0 }
            }
        } else if let rates = mixedRates {
            HintText(mixedRatesText(rates))
        } else {
            FormField(
                books.labels.taxPercent,
                text: Binding(get: { rateText }, set: { taxRate = $0 }),
                placeholder: defaultRate,
                keyboard: .decimalPad,
                tag: "expense-tax-rate"
            )
        }
    }

    private func mixedRatesText(_ rates: [Decimal]) -> String {
        let list = rates.map { rate in "\(Amounts.percent(rate))%" }.joined(separator: ", ")
        return BooksStrings.expenseQuickMixedRates(tax: books.labels.tax, rates: list)
    }

    // MARK: Loading

    /// The chart of accounts, to book the category to its own account; without it the expense goes to the default one.
    private func loadAccounts() async {
        guard online else { return }
        if let list = try? await books.store.accounts() {
            accounts = ExpenseCategories.expenseAccounts(list)
        }
    }

    private func readReceipt() async {
        guard reading == .loading, let id = documentId else { return }
        do {
            let prefill = try await books.store.billFromDocument(id: id)
            apply(prefill)
            reading = .ready
        } catch {
            if !Task.isCancelled { reading = .failed }
        }
    }

    private func apply(_ prefill: BillPrefill) {
        let total: String? = QuickExpense.totalFromPrefill(prefill).flatMap { value in value > 0 ? books.typed(Money.apiString(Amounts.cents(value))) : nil }
        let rates: [Decimal] = isUs ? [] : QuickExpense.rates(prefill)
        if let name = prefill.contactName { vendor = name }
        if let day = Days.of(prefill.issueDate) { date = day }
        if let total { amount = total }
        if !isUs, let rate = QuickExpense.mainRate(prefill) { taxRate = rate }
        if let first = prefill.items.first?.description.trimmed, !first.isEmpty, first != prefill.contactName {
            details = first
        }
        scanned = QuickExpenseScan(
            vendorName: prefill.contactName,
            contactId: prefill.matchedContactId,
            currency: prefill.currency,
            total: total,
            lines: rates.count > 1 ? prefill.items : nil,
            rates: rates
        )
    }

    // MARK: Saving

    private func queuedExpense(_ value: Decimal) -> QueuedExpense {
        let name = vendor.trimmed
        let scan = scanned
        // The supplier OCR matched, while its name is what was kept.
        let matched: String? = scan.flatMap { found in name == found.vendorName?.trimmed ? found.contactId : nil }
        let contactId = picked?.name == name ? picked?.id : matched
        let lines: [QueuedLine]? = scan.flatMap { found -> [QueuedLine]? in
            guard amount == found.total, let lines = found.lines else { return nil }
            return lines.map { line in
                QueuedLine(description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, taxRate: line.taxRate, sortOrder: line.sortOrder)
            }
        }
        // A US expense is booked at what was paid: the tax in it is part of the cost.
        let rate = isUs ? "0" : Amounts.plain(Amounts.parse(rateText.orIfBlank("0"), decimalPoint: books.decimalPoint))
        let useTax = isUs && accrueUseTax
        return QueuedExpense(
            amount: Amounts.plain(value),
            category: categoryLabel(category),
            description: details.trimmed.nilIfEmpty,
            vendorName: name.nilIfEmpty,
            contactId: contactId,
            currency: scan?.currency,
            date: date.iso,
            documentId: storedDocument,
            accountId: chosenAccountId.nilIfEmpty,
            taxRate: rate,
            receiptLines: lines,
            roundingDescription: BooksStrings.expenseQuickRounding,
            paymentMethod: chosenMethod,
            accrueUseTax: useTax,
            taxCode: useTax ? taxCode : nil
        )
    }

    private func save() {
        let value = Amounts.parse(amount, decimalPoint: books.decimalPoint)
        guard value > 0 else {
            amountError = BooksStrings.expenseQuickAmountError
            return
        }
        amountError = nil
        let expense = queuedExpense(value)
        // A photo taken offline is stored with the expense; a scanned one already was.
        let photo = storedDocument == nil ? receipt : nil
        let type = receiptType ?? "image/jpeg"
        let workspaceId = books.workspaceId
        let entityId = books.store.entityId
        let store = books.store
        saving = true
        Task {
            if !books.queue.isOnline {
                queue(expense, photo: photo, type: type, workspaceId: workspaceId, entityId: entityId)
                toaster.show(BooksStrings.expenseQuickSavedOffline)
                saving = false
                dismiss()
                return
            }
            var pending = expense
            do {
                if let photo, let bytes = readPhoto(photo) {
                    let id = try await store.uploadReceipt(LocalFile(bytes: bytes, fileName: OfflineQueue.receiptFileName(mimeType: type), mimeType: type))
                    storedDocument = id
                    pending.documentId = id
                }
                _ = try await store.createQuickExpense(pending.values(documentId: pending.documentId))
                dropReceipt()
                toaster.show(BooksStrings.expenseQuickSaved)
                saving = false
                dismiss()
            } catch let notBooked as QuickExpenseNotBooked {
                // The bill exists as a draft: saving again would create it twice.
                dropReceipt()
                let reason = ErrorTexts.describe(notBooked.cause, fallback: BooksStrings.expenseQuickSaveFailed)
                toaster.show(BooksStrings.expenseQuickNotBooked(reason: reason))
                saving = false
                dismiss()
            } catch {
                if BooksError.from(error).api.isNetwork {
                    queue(pending, photo: pending.documentId == nil ? photo : nil, type: type, workspaceId: workspaceId, entityId: entityId)
                    toaster.show(BooksStrings.expenseQuickQueuedRetry)
                    saving = false
                    dismiss()
                } else {
                    // The server answered: queueing would fail the same way on every sync.
                    toaster.show(ErrorTexts.describe(error, fallback: BooksStrings.expenseQuickSaveFailed))
                    saving = false
                }
            }
        }
    }

    /// Into the offline queue, with the photo when there is one to store; a receipt no longer needed is dropped.
    private func queue(_ expense: QueuedExpense, photo: String?, type: String, workspaceId: String, entityId: String?) {
        let kept = keptPhoto(photo, type: type)
        if kept == nil { dropReceipt() }
        books.queue.addExpense(workspaceId: workspaceId, entityId: entityId, expense: expense, receipt: kept)
    }

    /// The photo as the queue keeps it: it already is in the queue's folder.
    private func keptPhoto(_ path: String?, type: String) -> QueuedReceipt? {
        guard let path else { return nil }
        let url = books.queue.fileURL(path: path)
        guard FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) else { return nil }
        return QueuedReceipt(path: url.lastPathComponent, fileName: OfflineQueue.receiptFileName(mimeType: type), mimeType: type)
    }

    private func readPhoto(_ path: String) -> Data? {
        guard let data = try? Data(contentsOf: books.queue.fileURL(path: path)), !data.isEmpty else { return nil }
        return data
    }

    /// The receipt on this phone, once it is stored (or stays out of the queue).
    private func dropReceipt() {
        guard let receipt else { return }
        try? FileManager.default.removeItem(at: books.queue.fileURL(path: receipt))
    }
}
