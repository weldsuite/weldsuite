import SwiftUI
import WeldUI

/// How a column draws its values.
enum RecordTableValueStyle {
    /// Plain text, the grid's text, email and phone cells.
    case text
    /// A blue underlined link, the grid's url cells (Domains).
    case link
    /// A coloured chip, the grid's single-select cells (Status).
    case status
}

/// One column of a record table, as the platform's grid defines it
/// (`company-grid-config.ts`, `person-grid-config.ts`): its name, its Lucide
/// icon, its width in points and how its value is drawn.
struct RecordTableColumn<Row>: Identifiable {
    let id: String
    let title: String
    let icon: String
    let width: CGFloat
    var style: RecordTableValueStyle = .text
    let value: (Row) -> String?
}

/// A record list drawn as the platform's grid, made for a phone: the page
/// scrolls up and down as any list does, the name column stays put, and the
/// other columns slide sideways under it on their own, settling on a
/// column's edge. The header (the column names with their icons) sits in
/// the bar and follows the columns. Rows are 40 points high with a line
/// under each and between the columns. A tap opens the row; a long press
/// shows its actions.
struct RecordTable<Row: Identifiable>: View {
    /// The first column: its name and width on the web, and the row's name.
    let nameTitle: String
    let nameWidth: CGFloat
    let name: (Row) -> String
    /// The avatar's letters: one for a company, two for a person, as on the web.
    let initials: (Row) -> String
    let columns: [RecordTableColumn<Row>]
    let rows: [Row]
    var loadingMore = false
    var rowTag: String?
    let actions: (Row) -> [SheetAction]
    let onOpen: (Row) -> Void
    let onLastRow: () -> Void

    /// How far the columns have slid; only the header reads it, so sliding
    /// redraws the header and not every cell.
    @State private var slide = TableSlide()
    @State private var width: CGFloat = 0
    /// The row under the finger, lit in both halves of the table.
    @State private var pressed: Row.ID?

    /// The name column takes at most 45% of the screen, so the other columns show beside it.
    private var pinnedWidth: CGFloat {
        width > 0 ? min(nameWidth, (width * 0.45).rounded()) : nameWidth
    }

    var body: some View {
        ScrollView(.vertical) {
            LazyVStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top, spacing: 0) {
                        VStack(alignment: .leading, spacing: 0) {
                            ForEach(rows) { row in
                                nameCell(row)
                            }
                        }
                        .frame(width: pinnedWidth)
                        ScrollView(.horizontal) {
                            HStack(alignment: .top, spacing: 0) {
                                ForEach(columns) { column in
                                    VStack(alignment: .leading, spacing: 0) {
                                        ForEach(rows) { row in
                                            dataCell(column, row)
                                        }
                                    }
                                }
                            }
                            .scrollTargetLayout()
                            .onGeometryChange(for: CGFloat.self) { proxy in
                                proxy.frame(in: .named(TableSlide.space)).minX
                            } action: { value in
                                slide.offset = value
                            }
                        }
                        .coordinateSpace(.named(TableSlide.space))
                        .scrollTargetBehavior(.viewAligned)
                        .scrollIndicators(.hidden)
                    }
                    if loadingMore {
                        ProgressView()
                            .frame(maxWidth: .infinity)
                            .frame(height: RecordTableMetrics.rowHeight)
                    }
                    // Built only as it nears the screen: the end of the table loads the next page.
                    Color.clear
                        .frame(height: 1)
                        .onAppear(perform: onLastRow)
                    BottomSpace()
            }
        }
        // The column names sit in the bar, on the page colour up to the top of
        // the screen: rows slide under them rather than showing above them.
        .safeAreaInset(edge: .top, spacing: 0) {
            TableHeader(
                nameTitle: nameTitle,
                pinnedWidth: pinnedWidth,
                columns: columns.map { TableHeaderColumn(id: $0.id, title: $0.title, icon: $0.icon, width: $0.width) },
                slide: slide
            )
            .background(Tokens.Palette.background.ignoresSafeArea(edges: .top))
        }
        .background(Tokens.Palette.background)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    }

    // MARK: Cells

    private func nameCell(_ row: Row) -> some View {
        rowButton(row) {
            HStack(spacing: 6) {
                TableAvatar(initials: initials(row))
                Text(name(row))
                    .font(.inter(size: 14, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
            .padding(.leading, RecordTableMetrics.firstLeading)
            .padding(.trailing, RecordTableMetrics.cellPadding)
            .modifier(Cell(width: pinnedWidth))
        }
        // The name cell speaks for the whole row; the other cells stay silent.
        .accessibilityElement(children: .combine)
        .accessibilityLabel(([name(row)] + columns.compactMap { $0.value(row) }).joined(separator: ", "))
        .tagged(rowTag)
    }

    private func dataCell(_ column: RecordTableColumn<Row>, _ row: Row) -> some View {
        rowButton(row) {
            RecordTableValueCell(value: column.value(row), style: column.style, width: column.width)
        }
        .accessibilityHidden(true)
    }

    /// A cell that opens its row, lights the whole row while pressed and
    /// shows the row's actions on a long press.
    private func rowButton(_ row: Row, @ViewBuilder label: () -> some View) -> some View {
        Button {
            onOpen(row)
        } label: {
            label()
                .contentShape(Rectangle())
        }
        .buttonStyle(TableRowStyle(lit: pressed == row.id) { down in
            if down {
                pressed = row.id
            } else if pressed == row.id {
                pressed = nil
            }
        })
        .contextMenu {
            ForEach(actions(row)) { action in
                Button(role: action.destructive ? .destructive : nil, action: action.onClick) {
                    if let image = action.icon {
                        Label(action.label, image: image)
                    } else {
                        Text(action.label)
                    }
                }
                .tagged(action.tag)
            }
        } preview: {
            HStack(spacing: Tokens.Spacing.s) {
                TableAvatar(initials: initials(row))
                Text(name(row))
                    .font(.inter(size: 14, weight: .medium))
                    .foregroundStyle(Tokens.Palette.foreground)
                    .lineLimit(1)
            }
            .padding(Tokens.Spacing.m)
            .frame(width: 280, alignment: .leading)
            .background(Tokens.Palette.background)
        }
    }
}

/// One value of the grid, in its column's width and the row's height.
struct RecordTableValueCell: View {
    let value: String?
    let style: RecordTableValueStyle
    let width: CGFloat

    var body: some View {
        content
            .padding(.horizontal, RecordTableMetrics.cellPadding)
            .modifier(Cell(width: width))
    }

    @ViewBuilder
    private var content: some View {
        if let value {
            switch style {
            case .text:
                Text(value)
                    .font(.inter(size: 14))
                    .foregroundStyle(Tokens.Palette.foreground.opacity(0.8))
                    .lineLimit(1)
            case .link:
                Text(value)
                    .font(.inter(size: 14))
                    .underline()
                    .foregroundStyle(Tokens.Palette.link)
                    .lineLimit(1)
            case .status:
                TableStatusChip(status: value)
            }
        }
    }
}

/// How far the table's columns have slid sideways (zero or less).
@Observable
private final class TableSlide {
    static let space = "record-table-columns"
    var offset: CGFloat = 0
}

private struct TableHeaderColumn: Identifiable {
    let id: String
    let title: String
    let icon: String
    let width: CGFloat
}

/// The column names: the name column's fixed, the rest following the
/// columns as they slide. Its own view, so sliding redraws only this.
private struct TableHeader: View {
    let nameTitle: String
    let pinnedWidth: CGFloat
    let columns: [TableHeaderColumn]
    let slide: TableSlide

    var body: some View {
        HStack(spacing: 0) {
            Text(nameTitle)
                .modifier(HeaderLabel())
                .padding(.leading, RecordTableMetrics.firstLeading)
                .padding(.trailing, RecordTableMetrics.cellPadding)
                .modifier(Cell(width: pinnedWidth))
            // Laid over a strip that takes what is left of the width: the
            // names never ask for their full width, which would widen the page.
            Color.clear
                .frame(maxWidth: .infinity)
                .frame(height: RecordTableMetrics.rowHeight)
                .overlay(alignment: .leading) {
                    HStack(spacing: 0) {
                        ForEach(columns) { column in
                            HStack(spacing: 6) {
                                LucideIcon(column.icon)
                                    .frame(width: 14, height: 14)
                                Text(column.title)
                                    .modifier(HeaderLabel())
                            }
                            .foregroundStyle(Tokens.Palette.foreground.opacity(0.8))
                            .padding(.horizontal, RecordTableMetrics.cellPadding)
                            .modifier(Cell(width: column.width))
                        }
                    }
                    .fixedSize()
                    .offset(x: slide.offset)
                }
                .clipped()
        }
        .background(Tokens.Palette.background)
        .overlay(alignment: .bottom) { RecordTableLine(horizontal: true) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// The grid's measures (`grid-cell.tsx`, `grid-header.tsx`).
private enum RecordTableMetrics {
    static let rowHeight: CGFloat = 40
    static let cellPadding: CGFloat = 12
    /// The first column starts further in.
    static let firstLeading: CGFloat = 20
}

/// A header cell's words: 13 points, medium, in the foreground at 80%.
private struct HeaderLabel: ViewModifier {
    func body(content: Content) -> some View {
        content
            .font(.inter(size: 13, weight: .medium))
            .foregroundStyle(Tokens.Palette.foreground.opacity(0.8))
            .lineLimit(1)
    }
}

/// A cell of the grid: its column's width, the row's height, a line on its
/// right and one under it.
private struct Cell: ViewModifier {
    let width: CGFloat

    func body(content: Content) -> some View {
        content
            .frame(width: width, height: RecordTableMetrics.rowHeight, alignment: .leading)
            .clipped()
            .overlay(alignment: .trailing) { RecordTableLine(horizontal: false) }
            .overlay(alignment: .bottom) { RecordTableLine(horizontal: true) }
    }
}

/// The grid's 1-point border.
private struct RecordTableLine: View {
    let horizontal: Bool

    var body: some View {
        Rectangle()
            .fill(Tokens.Palette.border)
            .frame(width: horizontal ? nil : 1, height: horizontal ? 1 : nil)
    }
}

/// A row lights up while pressed, both its name and its other cells.
private struct TableRowStyle: ButtonStyle {
    let lit: Bool
    let onPress: (Bool) -> Void

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background(lit || configuration.isPressed ? Tokens.Palette.muted : Tokens.Palette.background)
            .onChange(of: configuration.isPressed) { _, down in onPress(down) }
    }
}

/// The grid's 22-point avatar: the house's rounded square, a hairline border
/// and the record's letters on the muted fill.
struct TableAvatar: View {
    let initials: String
    var size: CGFloat = 22
    /// Points added to the corner radius (WeldChat's header avatar adds 3).
    var extraRounding: CGFloat = 0
    /// The letters' size as a share of the avatar's.
    var letterScale: CGFloat = 0.45

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.32 + extraRounding, style: .continuous)
        Text(initials)
            .font(.inter(size: size * letterScale, weight: .medium))
            .foregroundStyle(Tokens.Palette.foreground)
            .frame(width: size, height: size)
            .background(Tokens.Palette.muted, in: shape)
            .overlay(shape.stroke(Tokens.Palette.border, lineWidth: 1))
            .accessibilityHidden(true)
    }
}

/// A status as the grid's select chip: 22 points high, 12-point medium words
/// on the status's tint (`companyStatusConfig`, `personStatusConfig`).
struct TableStatusChip: View {
    let status: String
    var label: String?

    var body: some View {
        let colors = Self.colors(status)
        Text(label ?? builtInStatusLabel(status))
            .font(.inter(size: 12, weight: .medium))
            .foregroundStyle(colors.text)
            .lineLimit(1)
            .padding(.horizontal, 8)
            .frame(height: 22)
            .background(colors.fill, in: RoundedRectangle(cornerRadius: 4))
    }

    /// Tailwind's 700 on 50 (400 on 950 in the dark), the web grid's pairs.
    static func colors(_ status: String) -> (text: Color, fill: Color) {
        switch status.lowercased() {
        case "active", "customer":
            return (Color(light: 0x047857, dark: 0x34D399), Color(light: 0xECFDF5, dark: 0x022C22))
        case "prospect":
            return (Color(light: 0x6D28D9, dark: 0xA78BFA), Color(light: 0xF5F3FF, dark: 0x2E1065))
        case "churned", "blacklisted":
            return (Color(light: 0xB91C1C, dark: 0xF87171), Color(light: 0xFEF2F2, dark: 0x450A0A))
        case "suspended", "left_company":
            return (Color(light: 0xB45309, dark: 0xFBBF24), Color(light: 0xFFFBEB, dark: 0x451A03))
        case "inactive":
            return (Color(light: 0x4B5563, dark: 0xB5BDC9), Color(light: 0xF3F4F6, dark: 0x2E3238))
        default:
            return (Tokens.Palette.secondaryForeground, Tokens.Palette.secondary)
        }
    }
}
