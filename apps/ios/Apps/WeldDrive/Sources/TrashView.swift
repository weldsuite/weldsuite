import SwiftUI
import WeldCore
import WeldUI

/// What was thrown away, the last thrown away first; it goes for good after 30 days.
struct TrashView: View {
    let drive: Drive
    @State private var model: DriveListModel

    init(drive: Drive) {
        self.drive = drive
        _model = State(initialValue: DriveListModel(store: drive.store))
    }

    private var items: [DriveItem]? {
        guard let listing = model.listing else { return nil }
        let items = listing.folders.map(DriveItem.folder) + listing.files.map(DriveItem.file)
        return items.sorted { ($0.deletedAt ?? .distantPast) > ($1.deletedAt ?? .distantPast) }
    }

    var body: some View {
        Group {
            if let items {
                list(items).refreshable { await model.load(.trash) }
            } else if model.error != nil {
                LoadErrorView(error: model.error) { await model.load(.trash) }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .navigationTitle(DriveStrings.trashTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if items?.isEmpty == false {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(DriveStrings.trashEmptyTrash) { drive.question = .emptyTrash }
                        .accessibilityIdentifier("empty-trash")
                }
            }
        }
        .task { await model.load(.trash) }
        .onChange(of: drive.store.changes) { _, _ in Task { await model.load(.trash) } }
        .realtimeRefresh(drive.env, topics: driveTopics) { await model.load(.trash) }
    }

    private func list(_ items: [DriveItem]) -> some View {
        ScrollView {
            if items.isEmpty {
                EmptyListView(text: EmptyText(icon: "lucide-trash-2", title: DriveStrings.trashEmpty, description: DriveStrings.trashEmptyDescription))
            } else {
                LazyVStack(alignment: .leading, spacing: 0) {
                    Text(DriveStrings.trashHint)
                        .font(.inter(.footnote))
                        .foregroundStyle(Tokens.Palette.mutedForeground)
                        .padding(.vertical, Tokens.Spacing.s)
                    ForEach(items) { item in
                        // It opens nowhere until it is restored.
                        ItemRow(drive: drive, item: item, subtitle: left(item), open: {}) {
                            Button { drive.restore(item) } label: { Label(DriveStrings.actionsRestore, image: "lucide-rotate-ccw") }
                                .accessibilityIdentifier("action-restore")
                            Button(role: .destructive) {
                                drive.question = .purge(item)
                            } label: {
                                Label(DriveStrings.actionsDeletePermanently, image: "lucide-trash-2")
                            }
                            .accessibilityIdentifier("action-purge")
                        }
                    }
                }
                .padding(.horizontal, Tokens.Spacing.l)
            }
        }
        .accessibilityIdentifier("trash-list")
    }

    private func left(_ item: DriveItem) -> String {
        let days = DriveLogic.daysLeft(item.deletedAt)
        return days == 0 ? DriveStrings.trashDeletingSoon : DriveStrings.trashDeletesIn(days: String(days))
    }
}
